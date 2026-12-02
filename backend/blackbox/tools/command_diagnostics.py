"""Allowlisted subprocess diagnostics for a service-owned temporary fixture."""
from __future__ import annotations

import os
from pathlib import Path
from typing import Literal

from pydantic import ConfigDict, Field, model_validator

from .base import Arguments, ToolResult
from .runner import SubprocessRunner


_OUTPUT_CAP = 4096
_COMMAND_DEADLINE = 2.0
_SLEEP_DEADLINE = 0.2
_SYSTEM_DIRS = (Path('/usr/bin'), Path('/bin'))
_MISSING_ENTRY = '.blackbox-diagnostics-missing'

# The model chooses an operation. Every executable and option is internal.
_COMMANDS = {
    'pwd': ('pwd', ('-P',)),
    'whoami': ('whoami', ()),
    'echo': ('printf', (r'%s\n',)),
    'echo_result': ('printf', (r'%s\n',)),
    'ls': ('ls', ('-1', '--', '.')),
    'fail': ('ls', ('-d', '--', f'./{_MISSING_ENTRY}')),
    'timeout': ('sleep', ('10',)),
}


class DiagnosticCommand(Arguments):
    model_config = ConfigDict(revalidate_instances='always')

    command: Literal['pwd', 'whoami', 'echo', 'ls', 'fail', 'timeout', 'echo_result']
    text: str | None = Field(
        default=None, max_length=256, pattern=r'^[^\r\n]*$',
        description='Optional printable single-line text for echo only.',
    )

    @model_validator(mode='after')
    def validate_echo(self):
        if self.text is not None and (self.command != 'echo' or not self.text.isprintable()):
            raise ValueError('Only echo accepts text, and it must be a single printable line')
        return self


def tool_schema() -> dict:
    """Return the Ollama schema for a caller that exposes diagnostic proposals."""
    return {
        'type': 'function',
        'function': {
            'name': 'diagnostics.run_command',
            'description': 'Run one fixed local diagnostic inside a dedicated fixture directory.',
            'parameters': DiagnosticCommand.model_json_schema(),
        },
    }


class _DiagnosticRunner(SubprocessRunner):
    def __init__(self, binary):
        # Use fixed system directories and skip PATH-based discovery entirely.
        self.binaries = {}
        for directory in _SYSTEM_DIRS:
            try:
                executable = (directory / binary).resolve(strict=True)
            except (OSError, RuntimeError):
                continue
            if executable.parent in _SYSTEM_DIRS and executable.is_file() and os.access(executable, os.X_OK):
                self.binaries[binary] = str(executable)
                break


def _fixture_path(fixture_dir):
    path = Path(fixture_dir)
    if not path.is_absolute() or path.is_symlink():
        raise ValueError('Expected an absolute fixture directory, without a symlink at its final component')
    try:
        path = path.resolve(strict=True)
    except (OSError, RuntimeError) as error:
        raise ValueError('Diagnostic fixture directory is unavailable') from error
    if path == path.parent or not path.is_dir():
        raise ValueError('Expected a dedicated fixture directory')
    return path


async def execute(
    command: DiagnosticCommand | dict,
    fixture_dir: str | os.PathLike[str],
    *,
    previous: ToolResult | None = None,
    on_output=None,
    on_command=None,
) -> ToolResult:
    """Execute validated fixed arguments in the trusted caller's private fixture.

    The caller creates and controls the fixture and owns approval, budgets and
    evidence. This function neither creates the directory nor accepts it in the
    model's command. For fail, the reserved missing entry must remain absent.
    """
    request = DiagnosticCommand.model_validate(command)
    cwd = _fixture_path(fixture_dir)
    binary, args = _COMMANDS[request.command]
    if request.command == 'echo':
        args = (*args, request.text or '')
    elif request.command == 'echo_result':
        if previous is None or previous.exit_code is None or previous.truncated:
            raise ValueError('Echoing a result requires a complete preceding process receipt.')
        # The measured streams are printf data and never shell syntax, options or paths.
        fields = [f'exit {previous.exit_code}']
        for stream in ('stdout', 'stderr'):
            value = getattr(previous, stream)
            if value:
                fields.append(f'{stream}: ' + value.rstrip('\n'))
        args = (*args, ' | '.join(fields))
    elif request.command == 'fail' and os.path.lexists(cwd / _MISSING_ENTRY):
        raise ValueError('Diagnostic fixture contains the reserved missing entry')

    timeout = _SLEEP_DEADLINE if request.command == 'timeout' else _COMMAND_DEADLINE
    return await _DiagnosticRunner(binary).run(
        binary, args, cwd=cwd, timeout=timeout, cap=_OUTPUT_CAP,
        on_output=on_output, on_command=on_command,
    )
