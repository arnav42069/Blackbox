"""Operator-side dashboard startup; credentials travel through the terminal or local browser."""
import os
import subprocess
from pathlib import Path

from .api.auth import TrustedBrowsers
from .processes import clean_stale, file_lock, launch, private_directory, select_instance, wait_healthy, wait_legacy_operation
from .settings import Settings


def present(data, port, focus=False, terminal=False):
    origin = f'http://127.0.0.1:{port}'
    helper = os.environ.get('BLACKBOX_DESKTOP_HELPER')
    graphical = helper and not terminal and not any(os.environ.get(k) for k in ('SSH_CONNECTION','SSH_CLIENT','SSH_TTY')) and (os.environ.get('WAYLAND_DISPLAY') or os.environ.get('DISPLAY'))
    if graphical and focus and subprocess.run([helper, '--focus']).returncode == 0:
        return
    link = origin + '/#pair=' + TrustedBrowsers(private_directory(data)).ticket()
    if graphical:
        subprocess.run([helper, link], check=True)
    else:
        print('Pairing URL:', link, flush=True)
        print('One use, expires in 120 seconds. Keep private.', flush=True)


def open_dashboard(pair_only=False):
    settings = Settings()
    settings.prepare()
    data = private_directory(settings.data_dir)
    with file_lock(data/'lifecycle.lock', timeout=5):
        instance = select_instance(data)
        if instance:
            wait_healthy(instance, timeout=5)
            port = instance.config['port']
        else:
            wait_legacy_operation(data)
            clean_stale(data)
            port = settings.port
            launch(dict(port=port,data_dir=str(data),config_dir=str(settings.config_dir),
                        model=settings.prefs.model,ollama_url=settings.ollama_url,no_browser=True))
    present(data, port, focus=True, terminal=pair_only)
