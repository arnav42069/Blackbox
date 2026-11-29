"""Restart disposable BlackBox against the shared Ollama service in Chromium."""
from argparse import ArgumentParser
from contextlib import ExitStack, contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
from threading import Event, Thread
import time

import httpx

from qa_ollama import OLLAMA_ORIGIN, ollama_benchmark_slot


ROOT = Path(__file__).resolve().parents[1]


def local_port():
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        return reservation.getsockname()[1]


@contextmanager
def service(command, log, env):
    with log.open('wb') as output:
        child = subprocess.Popen(command, cwd=ROOT, env=env, stdout=output, stderr=subprocess.STDOUT,
                                 start_new_session=True)
        try:
            yield child
        finally:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGTERM)
                try:
                    child.wait(10)
                except subprocess.TimeoutExpired:
                    os.killpg(child.pid, signal.SIGKILL)
                    child.wait()


def ready(url, child=None):
    with httpx.Client(timeout=1, trust_env=False) as client:
        for _ in range(100):
            if child is not None and child.poll() is not None:
                break
            try:
                if client.get(url).is_success:
                    return
            except httpx.TransportError:
                pass
            time.sleep(.1)
    raise RuntimeError(f'Provider or app failed readiness at {url}')


@contextmanager
def outage_proxy():
    """Inject an endpoint failure for this test alone while Ollama stays available."""
    offline = Event()

    class Handler(BaseHTTPRequestHandler):
        def forward(self):
            if (self.command, self.path) not in {('GET', '/api/tags'), ('GET', '/api/ps'),
                                                 ('POST', '/api/show'), ('POST', '/api/chat')}:
                self.send_error(404)
                return
            if offline.is_set():
                body = b'{"error":"Ollama temporarily unavailable"}'
                self.send_response(503)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            size = int(self.headers.get('Content-Length', '0'))
            body = self.rfile.read(size) if size else None
            headers = {'Content-Type': self.headers.get('Content-Type', 'application/json'),
                       'Accept-Encoding': 'identity'}
            try:
                upstream = httpx.stream(self.command, OLLAMA_ORIGIN + self.path,
                                        content=body, headers=headers, timeout=180, trust_env=False)
                with upstream as response:
                    self.send_response(response.status_code)
                    self.send_header('Content-Type', response.headers.get('Content-Type', 'application/json'))
                    if length := response.headers.get('Content-Length'):
                        self.send_header('Content-Length', length)
                    self.end_headers()
                    for chunk in response.iter_raw():
                        self.wfile.write(chunk)
            except httpx.RequestError:
                # A transport failure, including a truncated stream, closes this connection.
                return
            except (BrokenPipeError, ConnectionResetError):
                return

        do_GET = do_POST = forward

        def log_message(self, *_args):
            pass

    with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as proxy:
        thread = Thread(target=proxy.serve_forever)
        thread.start()
        try:
            yield f'http://127.0.0.1:{proxy.server_port}', offline
        finally:
            proxy.shutdown()
            thread.join()


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--installed', action='store_true', help='Use BlackBox installed in this Python environment')
    parser.add_argument('--provider-outage', action='store_true',
                        help='Interrupt the test app’s Ollama endpoint via a local proxy')
    args = parser.parse_args()
    resources = []
    last_sample = 0.0
    with ollama_benchmark_slot(), tempfile.TemporaryDirectory(prefix='blackbox-assessment-restart-') as tmp, ExitStack() as stack:
        ready(OLLAMA_ORIGIN + '/api/tags')
        instance = Path(tmp)
        (instance / 'config').mkdir(mode=0o700)
        (instance / 'config/config.yaml').write_text('num_ctx: 8192\nkeep_alive: 5m\n')
        port = local_port()
        origin = f'http://127.0.0.1:{port}'
        model_origin, offline = stack.enter_context(outage_proxy()) if args.provider_outage else (OLLAMA_ORIGIN, None)
        env = {**os.environ, 'PYTHONPATH': str(ROOT / 'backend'),
               'BLACKBOX_OLLAMA_URL': model_origin, 'BLACKBOX_ASSESSMENT_RESTART': '1',
               'BLACKBOX_ASSESSMENT_MODELS': 'qwen3.5:4b'}
        if args.provider_outage:
            env['BLACKBOX_ASSESSMENT_PROVIDER_OUTAGE'] = '1'
        else:
            env.pop('BLACKBOX_ASSESSMENT_PROVIDER_OUTAGE', None)
        app_cmd = [sys.executable, '-m', 'blackbox', '--no-browser', '--port', str(port),
                   '--model', 'qwen3.5:4b', '--data-dir', str(instance / 'data'),
                   '--config-dir', str(instance / 'config')]

        if args.installed:
            env.pop('PYTHONPATH', None)
            app_cmd = [str(Path(sys.executable).parent / 'blackbox'), *app_cmd[3:]]

        def start_app():
            group = stack.enter_context(ExitStack())
            app = group.enter_context(service(app_cmd, instance / 'server.log', env))
            ready(origin + '/api/health', app)
            return group, app

        app_group, app = start_app()
        print(f'Ready BlackBox PID {app.pid}, shared Ollama {OLLAMA_ORIGIN}', flush=True)
        with subprocess.Popen(['node', str(ROOT / 'scripts/qa_defensive_assessment.cjs'), tmp],
                              cwd=ROOT, env=env) as browser:
            try:
                deadline = time.monotonic() + 300
                while browser.poll() is None:
                    if offline is not None and (instance / 'stop-provider').exists():
                        (instance / 'stop-provider').unlink()
                        offline.set()
                        ready(origin + '/api/health', app)
                        (instance / 'provider-stopped').touch()
                    if offline is not None and (instance / 'recover-provider').exists():
                        (instance / 'recover-provider').unlink()
                        offline.clear()
                        ready(model_origin + '/api/tags')
                        ready(origin + '/api/health', app)
                        print(json.dumps({'provider_outage': {'mode': 'loopback proxy',
                                                              'unchanged_blackbox_pid': app.pid}}), flush=True)
                        (instance / 'provider-recovered').touch()
                    if (instance / 'restart').exists():
                        (instance / 'restart').unlink()
                        app_group.close()
                        app_group, app = start_app()
                        print(f'Ready BlackBox PID {app.pid}, shared Ollama {OLLAMA_ORIGIN}', flush=True)
                        (instance / 'restarted').touch()
                    if time.monotonic() > deadline:
                        raise TimeoutError('Restart validation exceeded five minutes')
                    if time.monotonic() - last_sample >= 2:
                        last_sample = time.monotonic()
                        try:
                            with httpx.Client(trust_env=False,timeout=1) as client:
                                models = client.get(OLLAMA_ORIGIN + '/api/ps').json().get('models', [])
                            for loaded in models:
                                resources.append({'sample_at':last_sample, 'name':loaded['name'],
                                                  'size_bytes':loaded.get('size'),'vram_bytes':loaded.get('size_vram'),
                                                  'context_length':loaded.get('context_length')})
                        except (httpx.HTTPError, ValueError):
                            pass
                    time.sleep(.1)
                print(json.dumps({'ollama_resources':resources}),flush=True)
                return browser.returncode
            finally:
                if browser.poll() is None:
                    browser.terminate()


if __name__ == '__main__':
    raise SystemExit(main())
