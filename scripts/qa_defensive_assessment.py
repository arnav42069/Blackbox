"""Verify the defensive assessment with real Chromium, curl, and installed Ollama models."""
from qa_command_diagnostics import main


if __name__ == '__main__':
    raise SystemExit(main('qa_defensive_assessment.cjs'))
