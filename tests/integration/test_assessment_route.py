"""Exercise scoped, packet-free assessment route diagnostics through the HTTP API."""

import asyncio
import shutil
import time
from types import SimpleNamespace

import pytest
import pytest_asyncio

from blackbox.core import scope
from blackbox.tools.base import ToolResult
from test_api import new


@pytest_asyncio.fixture
async def route_fixture():
    connections = []

    async def accept(_, writer):
        connections.append(writer.get_extra_info('peername'))
        writer.close()
        await writer.wait_closed()

    async with await asyncio.start_server(accept, '127.0.0.1', 0) as server:
        port = server.sockets[0].getsockname()[1]
        yield port, connections


async def authorize(client, sid, port, *, target='127.0.0.1', expires_at='session_end'):
    reply = await client.put(f'/api/sessions/{sid}/scope', json={
        'authorization_attested': True,
        'allowed_targets': [target],
        'allowed_ports': str(port),
        'expires_at': expires_at,
        'max_requests_per_run': 1,
    })
    assert reply.status_code == 200, reply.text


async def setup_assessment(client, port, *, target='127.0.0.1', expires_at='session_end'):
    sid = await new(client)
    await authorize(client, sid, port, target=target, expires_at=expires_at)
    base = f'/api/sessions/{sid}/defensive-assessment'
    reply = await client.post(base, json={
        'objective': 'Review one known HTTP endpoint',
        'endpoints': [f'http://{target}:{port}/status'],
    })
    assert reply.status_code == 200, reply.text
    assessment_id = reply.json()['id']
    approved = await client.post(base + '/approve', json={'assessment_id': assessment_id})
    assert approved.status_code == 200, approved.text
    return sid, base, {'assessment_id': assessment_id, 'index': 1, 'require_vpn': False}


@pytest.mark.skipif(shutil.which('ip') is None, reason='Requires iproute2 for the real kernel route check')
async def test_assessment_route_checks_loopback_without_a_request(client, app, route_fixture):
    port, connections = route_fixture
    sid, base, body = await setup_assessment(client, port)
    for require_vpn, status in ((False, 'route_available'), (True, 'vpn_required')):
        result = await client.post(base + '/route', json={**body, 'require_vpn': require_vpn})
        assert result.status_code == 200, result.text
        route = result.json()
        assert route['target'] == '127.0.0.1' and route['port'] == port
        assert route['interface'] == 'lo'
        assert route['vpn_route'] is False
        assert route['status'] == status

    response = await client.get(base)
    assessment = response.json()['assessment']
    assert not assessment['ready']
    assert all(endpoint['observation'] is None for endpoint in assessment['progress'])
    assert app.state.db.rows('SELECT id FROM runs WHERE session_id=?', (sid,)) == []
    assert connections == []


async def test_assessment_route_rejects_unauthorized_or_unlisted_endpoints(client, app, route_fixture):
    port, connections = route_fixture
    sid, base, body = await setup_assessment(client, port)
    for invalid in ({**body, 'index': 0}, {**body, 'index': 8}):
        result = await client.post(base + '/route', json=invalid)
        assert result.status_code == 400, result.text
    unauthenticated = await client.post(base + '/route', json=body, headers={'Authorization': ''})
    assert unauthenticated.status_code == 401
    other_sid, other_base, _ = await setup_assessment(client, port)
    assert other_sid != sid
    cross_session = await client.post(other_base + '/route', json=body)
    assert cross_session.status_code == 400
    await authorize(client, sid, port + 1 if port < 65535 else port - 1)
    changed = await client.post(base + '/route', json=body)
    assert changed.status_code == 400
    assert connections == []


async def test_assessment_route_denies_expired_scope(client, monkeypatch, route_fixture):
    port, connections = route_fixture
    expiry = time.time() + 60
    _, base, body = await setup_assessment(client, port, expires_at=expiry)
    monkeypatch.setattr(scope, 'time', SimpleNamespace(time=lambda: expiry + 1))
    expired = await client.post(base + '/route', json=body)
    assert expired.status_code == 400, expired.text
    assert connections == []



@pytest.mark.parametrize(('kernel', 'status', 'interface', 'vpn_route'), [
    (ToolResult(ok=True, stdout='[{"dev":"tun0"}]'), 'route_available', 'tun0', True),
    (ToolResult(ok=True, stdout='[{"dev":"eth0"}]'), 'vpn_required', 'eth0', False),
    (ToolResult(ok=True, stdout='[{"type":"unreachable"}]'), 'no_route', None, False),
    (ToolResult(ok=False, stderr='RTNETLINK answers: Network is unreachable'),
     'no_route', None, False),
    (ToolResult(ok=True, stdout='unexpected output'), 'unavailable', None, False),
])
async def test_assessment_route_classifies_kernel_results(
        client, app, monkeypatch, kernel, status, interface, vpn_route):
    target, port = '192.0.2.1', 8443  # Documentation address, never contacted.
    runner = app.state.agent.registry.runner
    monkeypatch.setitem(runner.binaries, 'ip', '/fixture/ip')
    lookups = []

    async def fake_run(binary, args, **options):
        lookups.append((binary, args))
        return kernel

    monkeypatch.setattr(runner, 'run', fake_run)
    _, base, body = await setup_assessment(client, port, target=target)
    result = await client.post(base + '/route', json={**body, 'require_vpn': True})
    assert result.status_code == 200, result.text
    route = result.json()
    assert (route['status'], route['interface'], route['vpn_route']) == (status, interface, vpn_route)
    assert route['reachability'] == 'unverified'
    assert (route['target'], route['port']) == (target, port)
    assert lookups == [('ip', ['-j', 'route', 'get', target])]
