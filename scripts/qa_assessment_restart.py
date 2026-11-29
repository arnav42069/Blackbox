"""Restart disposable Ollama and BlackBox processes midway through a Chromium assessment.

Build frontend/dist first. Set OLLAMA_MODELS to the readable model directory
containing qwen3.5:4b and run with the project Python environment.
"""
from argparse import ArgumentParser
from contextlib import ExitStack, contextmanager
import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import tempfile
import time

import httpx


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


def ready(url, child):
    with httpx.Client(timeout=1, trust_env=False) as client:
        for _ in range(100):
            if child.poll() is not None:
                break
            try:
                if client.get(url).is_success:
                    return
            except httpx.TransportError:
                pass
            time.sleep(.1)
    raise RuntimeError(f'Disposable process {child.pid} failed readiness')


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument('--installed', action='store_true', help='Use BlackBox installed in this Python environment')
    args = parser.parse_args()
    resources = []
    last_sample = 0.0
    with tempfile.TemporaryDirectory(prefix='blackbox-assessment-restart-') as tmp, ExitStack() as stack:
        instance = Path(tmp)
        port = local_port()
        model_port = local_port()
        origin = f'http://127.0.0.1:{port}'
        model_origin = f'http://127.0.0.1:{model_port}'
        env = {**os.environ, 'PYTHONPATH': str(ROOT / 'backend'), 'OLLAMA_HOST': model_origin,
               'BLACKBOX_OLLAMA_URL': model_origin, 'BLACKBOX_ASSESSMENT_RESTART': '1',
               'BLACKBOX_ASSESSMENT_MODELS': 'qwen3.5:4b'}
        app_cmd = [sys.executable, '-m', 'blackbox', '--no-browser', '--port', str(port),
                   '--model', 'qwen3.5:4b', '--data-dir', str(instance / 'data'),
                   '--config-dir', str(instance / 'config')]

        if args.installed:
            env.pop('PYTHONPATH', None)
            app_cmd = [str(Path(sys.executable).parent / 'blackbox'), *app_cmd[3:]]

        def start_services():
            group = stack.enter_context(ExitStack())
            model = group.enter_context(service(['ollama', 'serve'], instance / 'ollama.log', env))
            ready(model_origin + '/api/tags', model)
            app = group.enter_context(service(app_cmd, instance / 'server.log', env))
            ready(origin + '/api/health', app)
            print(f'Ready BlackBox PID {app.pid}, Ollama PID {model.pid}', flush=True)
            return group

        group = start_services()
        with subprocess.Popen(['node', str(ROOT / 'scripts/qa_defensive_assessment.cjs'), tmp],
                              cwd=ROOT, env=env) as browser:
            try:
                deadline = time.monotonic() + 300
                while browser.poll() is None:
                    if (instance / 'restart').exists():
                        (instance / 'restart').unlink()
                        group.close()
                        group = start_services()
                        (instance / 'restarted').touch()
                    if time.monotonic() > deadline:
                        raise TimeoutError('Restart validation exceeded five minutes')
                    if time.monotonic() - last_sample >= 2:
                        last_sample = time.monotonic()
                        try:
                            with httpx.Client(trust_env=False,timeout=1) as client:
                                models = client.get(model_origin + '/api/ps').json().get('models', [])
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
