import asyncio
import os
from pathlib import Path
import pwd
import shutil

import pytest
from pydantic import ValidationError

from blackbox.tools.command_diagnostics import DiagnosticCommand, execute, tool_schema


@pytest.mark.parametrize('arguments', [
    {},
    {'command': 'sh'},
    {'command': '/usr/bin/pwd'},
    {'command': 'ls -la'},
    {'command': 'pwd', 'cwd': '/tmp'},
    {'command': 'ls', 'path': '..'},
    {'command': 'whoami', 'argv': []},
    {'command': 'fail', 'text': 'other.txt'},
    {'command': 'echo_result', 'text': 'invented output'},
    {'command': 'echo', 'text': 42},
    {'command': 'echo', 'text': 'a' * 257},
    {'command': 'echo', 'text': 'line\nbreak'},
    {'command': 'echo', 'text': 'tab\tcharacter'},
    {'command': 'echo', 'text': '\x00'},
])
async def test_rejects_invalid_requests_on_both_boundaries(tmp_path, arguments):
    commands = []
    with pytest.raises(ValidationError):
        DiagnosticCommand.model_validate(arguments)
    with pytest.raises(ValidationError):
        await execute(arguments, tmp_path, on_command=commands.append)
    assert commands == []


async def test_execution_revalidates_model_instances(tmp_path):
    invalid = DiagnosticCommand(command='echo').model_copy(update={'text': 'a\nb'})
    with pytest.raises(ValidationError):
        await execute(invalid, tmp_path)


def test_ollama_tool_schema_limits_the_model_to_diagnostic_arguments():
    schema = tool_schema()
    assert schema['type'] == 'function'
    assert schema['function']['name'] == 'diagnostics.run_command'
    parameters = schema['function']['parameters']
    assert parameters['additionalProperties'] is False
    assert set(parameters['properties']) == {'command', 'text'}
    assert parameters['required'] == ['command']
    assert parameters['properties']['command']['enum'] == ['pwd', 'whoami', 'echo', 'ls', 'fail', 'timeout', 'echo_result']


async def test_pwd_and_whoami_use_real_fixed_system_binaries(tmp_path, monkeypatch):
    def unexpected_lookup(*args, **kwargs):
        pytest.fail('diagnostics must never search PATH')

    monkeypatch.setattr(shutil, 'which', unexpected_lookup)
    monkeypatch.setenv('PWD', '/unrelated')
    commands = []
    here = await execute(DiagnosticCommand(command='pwd'), tmp_path, on_command=commands.append)
    account = await execute({'command': 'whoami'}, tmp_path, on_command=commands.append)
    assert here.ok and here.exit_code == 0 and here.stderr == ''
    assert here.stdout == f'{tmp_path.resolve()}\n'
    assert account.ok and account.stdout == f'{pwd.getpwuid(os.geteuid()).pw_name}\n'
    assert [Path(argv[0]).name for argv in commands] == ['pwd', 'whoami']
    assert all(Path(argv[0]).parent in {Path('/usr/bin'), Path('/bin')} for argv in commands)
    assert here.elapsed_ms >= 0


async def test_echo_preserves_literal_data_and_streams_stdout(tmp_path):
    literal = "-- %s %b $(touch escaped) `touch escaped`; * > escaped & | \\c café"
    chunks = []
    commands = []
    result = await execute(
        {'command': 'echo', 'text': literal}, tmp_path,
        on_output=lambda stream, text: chunks.append((stream, text)), on_command=commands.append,
    )
    assert result.ok and result.exit_code == 0 and result.stderr == ''
    assert result.stdout == literal + '\n'
    assert chunks == [('stdout', literal + '\n')]
    argv, = commands
    assert Path(argv[0]).name == 'printf' and argv[1:] == [r'%s\n', literal]
    assert list(tmp_path.iterdir()) == []
    empty = await execute({'command': 'echo'}, tmp_path)
    assert empty.ok and empty.stdout == '\n'


async def test_ls_stays_in_fixture_and_does_not_traverse_entries(tmp_path):
    (tmp_path / 'outside.txt').touch()
    fixture = tmp_path / 'fixture'
    fixture.mkdir()
    (fixture / 'one.txt').touch()
    (fixture / 'nested').mkdir()
    (fixture / 'nested' / 'unlisted.txt').touch()
    (fixture / 'link').symlink_to(tmp_path, target_is_directory=True)
    result = await execute({'command': 'ls'}, fixture)
    assert result.ok and result.stderr == ''
    assert result.stdout.splitlines() == ['link', 'nested', 'one.txt']


async def test_ls_caps_output_from_a_large_fixture(tmp_path):
    for index in range(30):
        (tmp_path / f'{index:02d}-{"x" * 150}').touch()
    result = await execute({'command': 'ls'}, tmp_path)
    assert not result.ok and result.truncated
    assert result.summary == 'Output limit reached'
    assert 0 < len(result.stdout.encode()) <= 4096


async def test_fail_has_separate_stderr_nonzero_exit_and_streamed_output(tmp_path):
    chunks = []
    result = await execute(
        {'command': 'fail'}, tmp_path, on_output=lambda stream, text: chunks.append((stream, text)),
    )
    assert not result.ok and result.exit_code != 0 and result.stdout == ''
    assert 'No such file or directory' in result.stderr
    assert chunks == [('stderr', result.stderr)]
    assert not result.truncated and list(tmp_path.iterdir()) == []


async def test_fail_requires_reserved_entry_to_be_absent(tmp_path):
    (tmp_path / '.blackbox-diagnostics-missing').symlink_to('dangling')
    with pytest.raises(ValueError, match='reserved missing entry'):
        await execute({'command': 'fail'}, tmp_path)


async def test_invalid_fixture_is_rejected_before_launch(tmp_path):
    regular_file = tmp_path / 'file'
    regular_file.touch()
    link = tmp_path / 'link'
    link.symlink_to(tmp_path, target_is_directory=True)
    commands = []
    for invalid in ('.', '/', tmp_path / 'missing', regular_file, link):
        with pytest.raises(ValueError):
            await execute({'command': 'pwd'}, invalid, on_command=commands.append)
    assert commands == []


async def test_timeout_reaps_the_real_sleep_process_group(tmp_path, monkeypatch):
    spawn = asyncio.create_subprocess_exec
    groups = []

    async def inspect_spawn(*argv, **kwargs):
        assert argv[1:] == ('10',) and Path(argv[0]).name == 'sleep'
        assert kwargs['cwd'] == tmp_path.resolve()
        assert kwargs['start_new_session'] is True
        assert 'DIAGNOSTIC_PARENT_ONLY' not in kwargs['env']
        process = await spawn(*argv, **kwargs)
        assert os.getpgid(process.pid) == process.pid
        groups.append(process.pid)
        return process

    monkeypatch.setenv('DIAGNOSTIC_PARENT_ONLY', 'inert')
    monkeypatch.setattr(asyncio, 'create_subprocess_exec', inspect_spawn)
    result = await execute({'command': 'timeout'}, tmp_path)
    assert not result.ok and result.summary == 'Tool timed out'
    assert result.exit_code is not None and result.exit_code < 0
    assert not result.truncated and result.stdout == result.stderr == ''
    group, = groups
    with pytest.raises(ProcessLookupError):
        os.killpg(group, 0)


async def test_echo_result_requires_observed_input_and_treats_it_as_printf_data(tmp_path):
    with pytest.raises(ValueError, match='preceding process receipt'):
        await execute({'command': 'echo_result'}, tmp_path)
    previous = await execute({'command': 'echo', 'text': '$(touch escaped)'}, tmp_path)
    result = await execute({'command': 'echo_result'}, tmp_path, previous=previous)
    assert result.ok and result.stdout == 'exit 0 | stdout: $(touch escaped)\n'
    assert not list(tmp_path.iterdir())
    previous = await execute({'command': 'fail'}, tmp_path)
    result = await execute({'command': 'echo_result'}, tmp_path, previous=previous)
    assert result.ok and result.stdout == f'exit {previous.exit_code} | stderr: {previous.stderr}'
