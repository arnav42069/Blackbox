"""Read exact IPv4 loopback listeners at operator-authorized local ports."""
from __future__ import annotations

import re
from ipaddress import IPv4Address

_LOOPBACK = '127.0.0.1'
_TIMEOUT_SECONDS = 2
_OUTPUT_CAP = 8192
_ROW = re.compile(r'[ \t]*LISTEN[ \t]+[0-9]+[ \t]+[0-9]+[ \t]+(\S+)[ \t]+(\S+)[ \t]*')


def _result(summary, *, ports=(), stdout='', stderr='', exit_code=None, ok=False):
    return {
        'ports': list(ports), 'stdout': stdout, 'stderr': stderr,
        'exit_code': exit_code, 'ok': ok, 'summary': summary,
    }


def _listeners(stdout, allowed):
    ports, lines = set(), []
    for line in stdout.split('\n'):
        if not line.strip(' \t'):
            continue
        row = _ROW.fullmatch(line)
        if not row or row[2] not in {'0.0.0.0:*', '*:*'}:
            raise ValueError('Unexpected listener row')
        address, _, port_text = row[1].rpartition(':')
        if not re.fullmatch(r'[0-9]{1,5}', port_text):
            raise ValueError('Invalid listener port')
        port = int(port_text)
        if not 1 <= port <= 65535:
            raise ValueError('Invalid listener port')
        if address != '*':
            IPv4Address(address)
        if address == _LOOPBACK and port in allowed:
            ports.add(port)
            lines.append(line)
    return sorted(ports), ''.join(line + '\n' for line in lines)


async def observe_listeners(runner, ports: list[int]) -> dict:
    """Observe one exact loopback/port set. The caller supplies authorization.

    stdout contains only validated, in-scope rows. Incomplete or malformed
    output supplies no listeners.
    """
    if (not isinstance(ports, list) or not 1 <= len(ports) <= 16
            or any(type(port) is not int or not 1 <= port <= 65535 for port in ports)
            or len(set(ports)) != len(ports)):
        return _result('Expected 1–16 distinct TCP ports in 1–65535.')

    allowed = frozenset(ports)
    port_filter = ' or '.join(f'sport = :{port}' for port in sorted(allowed))
    expression = f'src {_LOOPBACK}/32 and ( {port_filter} )'
    try:
        result = await runner.run('ss', ['-H', '-n', '-l', '-t', '-4', expression],
                                  timeout=_TIMEOUT_SECONDS, cap=_OUTPUT_CAP)
    except TimeoutError:
        return _result('Local listener observation timed out.')
    except FileNotFoundError:
        return _result('Local listener observation requires ss.')
    except OSError:
        return _result('Could not start ss for local listener observation.')

    if len(result.stdout.encode()) + len(result.stderr.encode()) > _OUTPUT_CAP:
        return _result('Local listener output limit reached.', exit_code=result.exit_code)
    outcome = {'stderr': result.stderr, 'exit_code': result.exit_code}
    if result.truncated:
        return _result('Local listener output limit reached.', **outcome)
    if result.summary == 'Tool timed out':
        return _result('Local listener observation timed out.', **outcome)
    if result.exit_code is None and result.summary.startswith('Missing binary ss'):
        return _result('Local listener observation requires ss.', **outcome)
    if not result.ok or result.exit_code != 0 or result.stderr.strip():
        return _result('ss failed to observe local listeners.', **outcome)
    try:
        observed, stdout = _listeners(result.stdout, allowed)
    except ValueError:
        return _result('Malformed ss listener output.', **outcome)
    return _result('Exact loopback listeners observed.', ports=observed, stdout=stdout, ok=True, **outcome)
