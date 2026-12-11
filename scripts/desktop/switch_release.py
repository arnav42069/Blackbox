#!/usr/bin/env python3
"""Switch the installed loopback BlackBox without replacing user databases."""

import argparse
from contextlib import closing
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
from urllib.request import urlopen


def health(port):
    with urlopen(f"http://127.0.0.1:{port}/api/health", timeout=3) as response:
        return json.load(response)


def execute(argv, **kwargs):
    return subprocess.run(argv, cwd="/", capture_output=True, text=True, check=True, **kwargs).stdout


def validate_release(release, revision):
    if (release / "REVISION").read_text().strip() != revision:
        raise ValueError(f"Release stamp does not match {revision}")
    python = release / ".venv/bin/python"
    execute([python, "-I", "-m", "blackbox.release_assets"])
    actual = execute([python, "-I", "-c",
                      "from blackbox.build_info import release_info; print(release_info()['commit'])"])
    if actual.strip() != revision:
        raise ValueError("Installed package revision does not match the release stamp")


def compatible_config(release, saved):
    code = """import sys, yaml
from blackbox.settings import Preferences
text = sys.stdin.read()
values = yaml.safe_load(text) or {}
if 'ez' in values and 'ez' not in Preferences.model_fields:
    del values['ez']
    text = yaml.safe_dump(values)
Preferences.model_validate(values)
sys.stdout.write(text)
"""
    return execute([release / ".venv/bin/python", "-I", "-c", code], input=saved)


def write_config(path, value):
    with tempfile.NamedTemporaryFile(dir=path.parent, mode="w", delete=False) as tmp:
        pending = Path(tmp.name)
        tmp.write(value)
    try:
        os.replace(pending, path)
    finally:
        pending.unlink(missing_ok=True)


def start(release, config):
    code = """import json, sys
from pathlib import Path
from blackbox.processes import launch, file_lock
config = json.load(sys.stdin)
with file_lock(Path(config['data_dir']) / 'lifecycle.lock', timeout=5):
    result = launch({**config, 'no_browser': True})
print(result['pid'])
"""
    python = release.resolve() / ".venv/bin/python"
    return int(execute([python, "-I", "-c", code],
                       input=json.dumps(config)).strip())


def stop(release, config):
    execute([release / ".venv/bin/blackbox", "kill", "--data-dir", config["data_dir"],
             "--config-dir", config["config_dir"], "--port", str(config["port"])])


def write_launcher(path, original, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
        pending = Path(tmp.name)
        tmp.write(original)
        os.fchmod(tmp.fileno(), mode)
    try:
        execute(["bash", "-n", pending])
        os.replace(pending, path)
    finally:
        pending.unlink(missing_ok=True)


def point_release(link, target):
    if link.exists() and not link.is_symlink():
        raise ValueError(f"Expected a release symlink at {link}")
    if target is None:
        link.unlink(missing_ok=True)
        return
    with tempfile.TemporaryDirectory(dir=link.parent) as directory:
        pending = Path(directory) / "link"
        pending.symlink_to(target)
        os.replace(pending, link)


def checkpoint(data, config, dest, retention_days):
    with closing(sqlite3.connect((data / "blackbox.db").as_uri() + "?mode=ro", uri=True)) as live:
        for table in ("runs", "diagnostic_runs"):
            if live.execute(f"SELECT 1 FROM {table} WHERE status='running' LIMIT 1").fetchone():
                raise RuntimeError("Wait for active execution to finish before switching releases")
        for table, column in (("workspace_objectives", "state_json"), ("report_browser_reviews", "payload_json")):
            names = {r[1] for r in live.execute(f"PRAGMA table_info({table})")}
            if column in names and any(json.loads(row[0]).get("status") in {"running", "active", "executing"}
                                       for row in live.execute(f"SELECT {column} FROM {table}")):
                raise RuntimeError("Wait for active objectives or reviews to finish before switching releases")
        if live.execute("SELECT 1 FROM sessions WHERE updated_at < ? LIMIT 1",
                        (time.time() - retention_days * 86400,)).fetchone():
            raise RuntimeError("The saved retention policy would remove sessions during startup")
        with closing(sqlite3.connect(dest / "blackbox.db")) as backup:
            live.backup(backup)
            if backup.execute("PRAGMA integrity_check").fetchone() != ("ok",):
                raise RuntimeError("Database backup integrity check failed")
    if config.is_dir():
        shutil.copytree(config, dest / "config", symlinks=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("revision", help="Full Git SHA of an installed release")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if not re.fullmatch(r"[0-9a-f]{40}", args.revision) or not 1024 <= args.port <= 65535:
        parser.error("Specify a full Git SHA and valid port")

    os.umask(0o077)
    home = Path.home()
    install = home / ".local/opt/blackbox"
    releases = install / "releases"
    launcher = home / ".local/bin/blackbox"
    link = install / "production"
    data = home / ".local/share/blackbox"
    target = releases / args.revision[:7]
    source_launcher = Path(__file__).with_name("launcher")
    with (install / "promotion.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        current = health(args.port)
        prior = releases / current["commit"][:7]
        validate_release(prior, current["commit"])
        validate_release(target, args.revision)
        if current["commit"] == args.revision:
            print("The requested release is already healthy.")
            return
        config_record = json.loads((data / "instance.json").read_text())
        config = config_record["config"]
        if (current["instance_id"] != config_record["id"] or current["pid"] != config_record["pid"]
                or config["data_dir"] != str(data) or config["port"] != args.port):
            raise RuntimeError("Live backend identity does not match the canonical instance record")
        config_dir = Path(config["config_dir"])
        config_file = config_dir / "config.yaml"
        saved_config = config_file.read_text() if config_file.exists() else ""
        next_config = compatible_config(target, saved_config)
        prefs = json.loads(execute([prior / ".venv/bin/python", "-I", "-c",
            "import json,sys;from blackbox.settings import Settings;s=Settings(data_dir=sys.argv[1],config_dir=sys.argv[2]);s.prepare();print(s.prefs.model_dump_json())",
            data, config_dir]))
        if link.exists() and not link.is_symlink():
            raise ValueError(f"Expected a release symlink at {link}")
        previous_pointer = os.readlink(link) if link.is_symlink() else None
        backup = Path(tempfile.mkdtemp(prefix="switch-", dir=install))
        checkpoint(data, config_dir, backup, prefs["retention_days"])
        shutil.copy2(launcher, backup / "launcher")
        (backup / "previous.json").write_text(json.dumps({"commit": current["commit"], "config": config}))
        stop(prior, config)
        try:
            if next_config != saved_config:
                write_config(config_file, next_config)
            pid = start(target, config)
            running = health(args.port)
            if running["commit"] != args.revision or running["pid"] != pid:
                raise RuntimeError("Unexpected backend after startup")
            point_release(link, target)
            write_launcher(launcher, source_launcher.read_bytes(), 0o755)
        except BaseException:
            try:
                stop(target, config)
            finally:
                if next_config != saved_config:
                    write_config(config_file, saved_config)
                start(prior, config)
                point_release(link, previous_pointer)
                write_launcher(launcher, (backup / "launcher").read_bytes(), 0o755)
            raise
        print(f"BlackBox {args.revision[:7]} healthy on port {args.port}. Previous release {current['commit'][:7]}.")
        print(f"Recovery snapshot: {backup}")
        print(f"Launch with blackbox, or use blackbox pair over SSH.")


if __name__ == "__main__":
    main()
