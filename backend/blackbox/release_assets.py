"""Filesystem resources shared by the installed server and its release builder."""
from html.parser import HTMLParser
from pathlib import Path


PACKAGE_DIR = Path(__file__).resolve().parent
PROMPT = PACKAGE_DIR / "prompts" / "agent_system.txt"
# An editable checkout serves Vite's output directly. Wheels own their static files.
_source = PACKAGE_DIR.parents[1]
FRONTEND = (_source / "frontend" / "dist" if PACKAGE_DIR == _source / "backend" / "blackbox"
            and (_source / "pyproject.toml").is_file() else PACKAGE_DIR / "static")


class _EntryAssets(HTMLParser):
    def __init__(self):
        super().__init__()
        self.scripts = []
        self.stylesheets = []
        self.modulepreloads = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == "script" and "src" in attrs:
            self.scripts.append(attrs["src"])
        if tag == "link":
            rel = (attrs.get("rel") or "").lower().split()
            if "stylesheet" in rel:
                self.stylesheets.append(attrs.get("href"))
            if "modulepreload" in rel:
                self.modulepreloads.append(attrs.get("href"))


def _resolve_inside_frontend(path, root):
    try:
        resolved = path.resolve()
    except (OSError, RuntimeError) as error:
        raise ValueError(f"Cannot resolve dashboard resource: {path}") from error
    if not resolved.is_relative_to(root):
        raise ValueError(f"Dashboard resource resolves outside the packaged frontend: {path}")
    return resolved


def validate_assets(prompt=PROMPT, frontend=FRONTEND):
    if not prompt.is_file() or not prompt.read_text(encoding="utf-8").strip():
        raise ValueError(f"Missing or empty BlackBox system prompt: {prompt}")
    root = frontend.resolve()
    index = frontend / "index.html"
    entry_path = _resolve_inside_frontend(index, root)
    if not entry_path.is_file():
        raise ValueError(f"Missing dashboard entry point: {index}. Build the frontend before installation.")
    entry = _EntryAssets()
    entry.feed(entry_path.read_text(encoding="utf-8"))
    if not entry.scripts or not entry.stylesheets:
        raise ValueError(f"Dashboard entry point lacks built scripts or stylesheets: {index}")
    for url in entry.scripts + entry.stylesheets + entry.modulepreloads:
        if not url or not url.startswith("/assets/") or ".." in Path(url).parts:
            raise ValueError(f"Invalid dashboard resource reference: {url}")
        asset = frontend / url.lstrip("/")
        resolved = _resolve_inside_frontend(asset, root)
        if not resolved.is_file() or not resolved.stat().st_size:
            raise ValueError(f"Missing or empty dashboard resource: {asset}")


if __name__ == "__main__":
    validate_assets()
