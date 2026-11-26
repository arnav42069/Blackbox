from contextlib import ExitStack
import shutil
import socket
from unittest.mock import AsyncMock

import pytest

from blackbox.core.local_listeners import observe_listeners
from blackbox.tools.base import ToolResult
from blackbox.tools.runner import SubprocessRunner


def fake_runner(*, stdout='', stderr='', exit_code=0, ok=True, summary='', truncated=False):
    runner = AsyncMock(spec=SubprocessRunner)
    runner.run.return_value = ToolResult(
        stdout=stdout, stderr=stderr, exit_code=exit_code, ok=ok, summary=summary, truncated=truncated,
    )
    return runner


async def test_actual_loopback_listeners_are_limited_to_approved_ports():
    executable = shutil.which('ss')
    if executable is None:
        pytest.skip('ss unavailable')
    runner = SubprocessRunner()
    runner.binaries['ss'] = executable
    with ExitStack() as resources:
        first, second, inactive = [
            resources.enter_context(socket.socket(socket.AF_INET, socket.SOCK_STREAM)) for _ in range(3)
        ]
        for sock in (first, second, inactive):
            sock.bind(('127.0.0.1', 0))
        first.listen()
        second.listen()
        first_port, second_port, inactive_port = [
            sock.getsockname()[1] for sock in (first, second, inactive)
        ]

        both = await observe_listeners(runner, [second_port, inactive_port, first_port])
        assert both['ok'], both
        assert both['exit_code'] == 0 and both['stderr'] == ''
        assert both['ports'] == sorted([first_port, second_port])
        assert f'127.0.0.1:{inactive_port}' not in both['stdout']

        restricted = await observe_listeners(runner, [first_port])
        assert restricted['ok'] and restricted['ports'] == [first_port]
        assert f'127.0.0.1:{second_port}' not in restricted['stdout']


async def test_address_and_port_are_checked_again_when_filter_output_is_overbroad():
    inside = 'LISTEN 0 128 127.0.0.1:8100 0.0.0.0:*\n'
    runner = fake_runner(stdout=(
        'LISTEN 0 128 127.0.0.2:8100 0.0.0.0:*\n'
        + inside
        + 'LISTEN 0 128 0.0.0.0:8101 0.0.0.0:*\n'
        + 'LISTEN 0 128 *:8101 *:*\n'
        + 'LISTEN 0 128 127.0.0.1:8123 0.0.0.0:*\n'
        + inside
    ))

    result = await observe_listeners(runner, [8101, 8100])
    assert result == {
        'ports': [8100], 'stdout': inside * 2, 'stderr': '', 'exit_code': 0,
        'ok': True, 'summary': 'Exact loopback listeners observed.',
    }
    runner.run.assert_awaited_once_with(
        'ss', ['-H', '-n', '-l', '-t', '-4', 'src 127.0.0.1/32 and ( sport = :8100 or sport = :8101 )'],
        timeout=2, cap=8192,
    )


async def test_empty_stdout_is_a_successful_observation_of_no_listeners():
    runner = fake_runner()
    result = await observe_listeners(runner, [80])
    assert result['ok'] and result['ports'] == [] and result['stdout'] == ''
    runner.run.assert_awaited_once()


@pytest.mark.parametrize('ports', [
    [], list(range(1, 18)), [80, 80], [True], [0], [-1], [65536],
    ['80'], [80.0], ['80 or sport = :81'], (80,), None,
])
async def test_invalid_port_sets_fail_before_invocation(ports):
    runner = fake_runner()
    result = await observe_listeners(runner, ports)
    assert result == {
        'ports': [], 'stdout': '', 'stderr': '', 'exit_code': None, 'ok': False,
        'summary': 'Expected 1–16 distinct TCP ports in 1–65535.',
    }
    runner.run.assert_not_awaited()


async def test_sixteen_authorized_ports_and_boundary_numbers():
    runner = fake_runner()
    result = await observe_listeners(runner, [65535, *range(15, 0, -1)])
    assert result['ok'] and result['ports'] == []
    expression = runner.run.await_args.args[1][-1]
    assert expression.count('sport =') == 16
    assert expression.startswith('src 127.0.0.1/32 and ( sport = :1 or ')
    assert expression.endswith('sport = :65535 )')


@pytest.mark.parametrize('line', [
    'unexpected output',
    'LISTEN NaN 128 127.0.0.1:8100 0.0.0.0:*',
    'LISTEN 0 128 127.0.0.1:http 0.0.0.0:*',
    'LISTEN 0 128 127.0.0.1:65536 0.0.0.0:*',
    'LISTEN 0 128 127.0.0.259:8100 0.0.0.0:*',
    'LISTEN 0 128 127.0.0.1:8100',
    'LISTEN 0 128 127.0.0.1:8100 127.0.0.2:80',
    'LISTEN 0 128 127.0.0.1:8100 0.0.0.0:* users:(("sample",pid=1,fd=2))',
    'ESTAB 0 128 127.0.0.1:8100 0.0.0.0:*',
])
async def test_malformed_output_supplies_no_partial_evidence(line):
    runner = fake_runner(stdout='LISTEN 0 128 127.0.0.1:8100 0.0.0.0:*\n' + line + '\n')
    result = await observe_listeners(runner, [8100])
    assert not result['ok'] and result['ports'] == [] and result['stdout'] == ''
    assert result['exit_code'] == 0 and result['summary'] == 'Malformed ss listener output.'


@pytest.mark.parametrize(('fields', 'summary'), [
    ({'ok': False, 'exit_code': 1, 'stderr': 'error\n'}, 'ss failed to observe local listeners.'),
    ({'ok': False, 'exit_code': None, 'summary': 'Missing binary ss; install it and restart BlackBox'},
     'Local listener observation requires ss.'),
    ({'ok': False, 'exit_code': -15, 'summary': 'Tool timed out'}, 'Local listener observation timed out.'),
    ({'ok': False, 'exit_code': -9, 'truncated': True}, 'Local listener output limit reached.'),
    ({'stderr': 'netlink diagnostic\n'}, 'ss failed to observe local listeners.'),
])
async def test_runner_failure_has_fixed_summary_and_no_partial_ports(fields, summary):
    runner = fake_runner(stdout='LISTEN 0 128 127.0.0.1:8100 0.0.0.0:*\n', **fields)
    result = await observe_listeners(runner, [8100])
    assert result == {
        'ports': [], 'stdout': '', 'stderr': fields.get('stderr', ''), 'exit_code': fields.get('exit_code', 0),
        'ok': False, 'summary': summary,
    }
    runner.run.assert_awaited_once()


@pytest.mark.parametrize(('error', 'summary'), [
    (TimeoutError, 'Local listener observation timed out.'),
    (FileNotFoundError, 'Local listener observation requires ss.'),
    (PermissionError, 'Could not start ss for local listener observation.'),
])
async def test_invocation_exception_does_not_retry_or_report_listeners(error, summary):
    runner = fake_runner()
    runner.run.side_effect = error('private system detail')
    result = await observe_listeners(runner, [80])
    assert result == {
        'ports': [], 'stdout': '', 'stderr': '', 'exit_code': None, 'ok': False, 'summary': summary,
    }
    runner.run.assert_awaited_once()


async def test_oversized_output_is_rejected_even_if_runner_does_not_flag_it():
    runner = fake_runner(stderr='é' * 4097)
    result = await observe_listeners(runner, [80])
    assert not result['ok'] and result['ports'] == [] and result['stdout'] == result['stderr'] == ''
    assert result['summary'] == 'Local listener output limit reached.'


async def test_observation_uses_same_authorized_ports_before_and_after_runner_await():
    requested = [8100]
    runner = fake_runner()

    async def run(*args, **kwargs):
        requested.append(8101)
        return ToolResult(
            ok=True, exit_code=0, summary='ss exited 0',
            stdout='LISTEN 0 128 127.0.0.1:8101 0.0.0.0:*\n',
        )

    runner.run.side_effect = run
    result = await observe_listeners(runner, requested)
    assert result['ok'] and result['ports'] == [] and result['stdout'] == ''
    runner.run.assert_awaited_once()
