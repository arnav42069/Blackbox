"""Run the defensive HTTP review acceptance with real Chromium, curl and local Ollama."""
from qa_command_diagnostics import main


if __name__ == '__main__':
    raise SystemExit(main('qa_defensive_http.cjs'))
