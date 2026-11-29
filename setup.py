"""Include the Vite production bundle in binary releases."""
import os
from pathlib import Path
import re
import subprocess
import runpy
from shutil import copytree

from setuptools import setup
from setuptools.command.build_py import build_py


class BuildWithDashboard(build_py):
    def run(self):
        root = Path(__file__).resolve().parent
        assets = runpy.run_path(str(root / "backend/blackbox/release_assets.py"))
        assets["validate_assets"]()
        super().run()
        destination = Path(self.build_lib) / "blackbox"
        revision = os.environ.get("BLACKBOX_BUILD_COMMIT")
        if not revision and (root / ".git").exists():
            revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=root, text=True).strip()
            if subprocess.check_output(["git", "status", "--porcelain", "--untracked-files=no"], cwd=root, text=True):
                revision = None
        if revision:
            if not re.fullmatch(r"[0-9a-f]{40}", revision):
                raise ValueError("BLACKBOX_BUILD_COMMIT must be a full lowercase Git commit SHA")
            (destination / "BUILD_COMMIT").write_text(revision + "\n", encoding="ascii")
        else:
            (destination / "BUILD_COMMIT").unlink(missing_ok=True)
        copytree(root / "frontend/dist", destination / "static", dirs_exist_ok=True)
        assets["validate_assets"](destination / "prompts/agent_system.txt", destination / "static")


setup(cmdclass={"build_py": BuildWithDashboard})
