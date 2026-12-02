"""Run Chromium and real qwen3.5:4b against a private BlackBox diagnostic fixture.

Build the frontend first, then run:
  PYTHONPATH=backend .venv/bin/python scripts/qa_command_diagnostics.py
"""
from __future__ import annotations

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


def main(browser_script="qa_command_diagnostics.cjs", *, installed=False):
    if not (ROOT / 'frontend/dist/index.html').is_file():
        raise SystemExit('Build the frontend before running the command diagnostics acceptance.')
    with socket.socket() as reservation:
        reservation.bind(('127.0.0.1', 0))
        port = reservation.getsockname()[1]
    with tempfile.TemporaryDirectory(prefix='blackbox-diagnostics-qa-') as directory:
        instance = Path(directory)
        log = instance / 'server.log'
        command = [
            sys.executable, '-m', 'blackbox', '--no-browser', '--port', str(port),
            '--model', 'qwen3.5:4b', '--data-dir', str(instance / 'data'), '--config-dir', str(instance / 'config'),
        ]
        environment = os.environ.copy()
        if installed:
            environment.pop('PYTHONPATH', None)
            command.insert(1, '-I')
        else:
            environment['PYTHONPATH'] = str(ROOT / 'backend')
        with log.open('wb') as output:
            server = subprocess.Popen(command, cwd=instance if installed else ROOT, env=environment, stdout=output,
                                      stderr=subprocess.STDOUT, start_new_session=True)
        try:
            deadline = time.monotonic() + 10
            origin = f'http://127.0.0.1:{port}'
            with httpx.Client(trust_env=False, timeout=1) as client:
                while time.monotonic() < deadline and server.poll() is None:
                    try:
                        if client.get(origin + '/api/health').is_success and '/#pair=' in log.read_text():
                            break
                    except httpx.TransportError:
                        pass
                    time.sleep(.15)
                else:
                    raise SystemExit('The disposable BlackBox instance failed readiness.')
            return subprocess.run(['node', str(ROOT / 'scripts' / browser_script), str(instance)],
                                  cwd=ROOT, timeout=300).returncode
        finally:
            if server.poll() is None:
                server.send_signal(signal.SIGTERM)
                try:
                    server.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    server.kill()
                    server.wait(timeout=3)


if __name__ == '__main__':
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--installed', action='store_true', help='Run the package installed in this Python environment.')
    parser.add_argument('--receipt-recovery', action='store_true', help='Check a dependent recovery command and browser disconnection.')
    args = parser.parse_args()
    scenario = 'qa_diagnostic_receipts.cjs' if args.receipt_recovery else 'qa_command_diagnostics.cjs'
    raise SystemExit(main(scenario, installed=args.installed))
