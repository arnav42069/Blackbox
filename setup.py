"""Include the Vite production bundle in binary releases."""
from pathlib import Path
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
        copytree(root / "frontend/dist", destination / "static", dirs_exist_ok=True)
        assets["validate_assets"](destination / "prompts/agent_system.txt", destination / "static")


setup(cmdclass={"build_py": BuildWithDashboard})
