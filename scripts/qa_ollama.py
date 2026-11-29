"""Shared coordination for BlackBox QA jobs that use the local Ollama GPU."""
from contextlib import contextmanager
from fcntl import LOCK_EX, LOCK_NB, flock
import os
from pathlib import Path


OLLAMA_ORIGIN = 'http://127.0.0.1:11434'


@contextmanager
def ollama_benchmark_slot():
    """Allow one local model benchmark per user, across different journals."""
    directory = Path(os.environ.get('XDG_CACHE_HOME') or Path.home() / '.cache') / 'blackbox'
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (directory / 'ollama-benchmark.lock').open('a') as lock:
        try:
            flock(lock, LOCK_EX | LOCK_NB)
        except BlockingIOError:
            raise SystemExit('Another BlackBox QA job is using Ollama. Resume this journal after it finishes.') from None
        yield
