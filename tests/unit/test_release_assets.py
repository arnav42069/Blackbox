import pytest

from blackbox.release_assets import PROMPT, validate_assets


def test_system_prompt_resolves_outside_checkout(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    assert PROMPT.is_absolute() and PROMPT.is_file()
    assert "You are BlackBox" in PROMPT.read_text()


@pytest.mark.parametrize("missing", ["agent_system.txt", "index.html", "assets/ui.js", "assets/ui.css"])
def test_incomplete_release_is_rejected(tmp_path, missing):
    (tmp_path / "assets").mkdir()
    files = {"agent_system.txt": "Local system prompt", "index.html":
             '<script src="/assets/ui.js"></script><link rel="stylesheet" href="/assets/ui.css">',
             "assets/ui.js": "export {}", "assets/ui.css": "body {}"}
    for name, content in files.items():
        (tmp_path / name).write_text(content)
    validate_assets(tmp_path / "agent_system.txt", tmp_path)
    (tmp_path / missing).unlink()
    with pytest.raises(ValueError, match=missing):
        validate_assets(tmp_path / "agent_system.txt", tmp_path)
