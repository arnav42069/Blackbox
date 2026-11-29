"""API tests for a defensive report over explicitly approved loopback HEAD receipts."""
import asyncio
import json
import time
from types import SimpleNamespace

import pytest
import pytest_asyncio

from blackbox.core import scope
from test_api import finish, new


@pytest_asyncio.fixture
async def endpoints(app, monkeypatch):
    # Exercise the native HEAD adapter so this fixture never launches a subprocess.
    monkeypatch.setitem(app.state.agent.registry.runner.binaries, 'curl', None)
    requests = []
    received = asyncio.Event()
    respond = asyncio.Event()
    respond.set()
    headers = {
        '/status': b'X-Content-Type-Options: nosniff\r\n',
        '/reference': b"Content-Security-Policy: default-src 'self'; frame-ancestors 'none'\r\n",
    }

    async def handle(reader, writer):
        try:
            incoming = await reader.readuntil(b'\r\n\r\n')
            method, path, _ = incoming.split(b'\r\n', 1)[0].decode().split()
            requests.append((method, path))
            received.set()
            await respond.wait()
            status = b'200 OK' if method == 'HEAD' and path in headers else b'404 Not Found'
            writer.write(
                b'HTTP/1.1 ' + status + b'\r\nContent-Type: text/html\r\n'
                + headers.get(path, b'') + b'Content-Length: 0\r\nConnection: close\r\n\r\n'
            )
            await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    async with await asyncio.start_server(handle, '127.0.0.1', 0) as server:
        port = server.sockets[0].getsockname()[1]
        urls = [f'http://127.0.0.1:{port}{path}' for path in headers]
        try:
            yield SimpleNamespace(port=port, urls=urls, requests=requests, received=received, respond=respond)
        finally:
            respond.set()


def assessment_path(sid):
    return f'/api/sessions/{sid}/defensive-assessment'


async def attest(client, sid, endpoints, target='127.0.0.1', *, expires_at='session_end'):
    response = await client.put(f'/api/sessions/{sid}/scope', json={
        'authorization_attested': True,
        'allowed_targets': [target],
        'allowed_ports': str(endpoints.port),
        'expires_at': expires_at,
        'max_requests_per_run': 1,
    })
    assert response.status_code == 200, response.text


async def propose(client, sid, endpoints):
    return await client.post(assessment_path(sid), json={
        'objective': 'Review header controls on two known responses',
        'endpoints': endpoints,
    })


async def snapshot(client, sid):
    response = await client.get(assessment_path(sid))
    assert response.status_code == 200, response.text
    return response.json()


async def change(client, sid, assessment_id, action, *, expected=200):
    response = await client.post(f'{assessment_path(sid)}/{action}', json={'assessment_id': assessment_id})
    assert response.status_code == expected, response.text
    return response.json()


async def prepare(client, endpoints, *, expires_at='session_end'):
    sid = await new(client)
    await attest(client, sid, endpoints, expires_at=expires_at)
    response = await propose(client, sid, endpoints.urls)
    assert response.status_code == 200, response.text
    return sid, response.json()['id']


async def start_head(client, sid, url):
    base = f'/api/sessions/{sid}'
    response = await client.post(f'{base}/messages', data={
        'text': f'Read the HTTP headers at {url} with one HEAD request.',
    })
    assert response.status_code == 200, response.text
    run_id = response.json()['run_id']
    async with asyncio.timeout(5):
        while True:
            session = await client.get(base)
            assert session.status_code == 200, session.text
            state = session.json()
            approvals = [
                e for e in state['events'] if e['run_id'] == run_id and e['type'] == 'approval_required'
            ]
            if approvals:
                approval, = approvals
                assert approval['name'] == 'web.inspect'
                assert approval['args']['url'] == url and approval['args']['method'] == 'HEAD'
                return approval
            assert state['status'] == 'running', state
            await asyncio.sleep(0.01)


async def authorize_head(client, sid, tool_id, approve=True, *, expected=200):
    response = await client.post(f'/api/sessions/{sid}/approvals/{tool_id}', json={'approve': approve})
    assert response.status_code == expected, response.text


async def capture(client, app, sid, url):
    approval = await start_head(client, sid, url)
    await authorize_head(client, sid, approval['tool_id'])
    assert (await asyncio.wait_for(finish(app, sid), 5))['status'] == 'completed'
    return approval['tool_id']


def receipt_ids(assessment):
    return [entry['observation']['evidence_id'] if entry['observation'] else None
            for entry in assessment['progress']]


@pytest_asyncio.fixture(autouse=True)
async def manual_mode(client):
    response = await client.patch('/api/config', json={'mode': 'manual'})
    assert response.status_code == 200, response.text


async def test_scope_assessment_and_tool_approval_have_distinct_session_identity(client, app, endpoints):
    sid = await new(client)
    other = await new(client)
    assert (await propose(client, sid, endpoints.urls)).status_code == 400
    await attest(client, sid, endpoints, '127.0.0.0/24')
    assert (await propose(client, sid, endpoints.urls)).status_code == 400
    await attest(client, sid, endpoints)
    await attest(client, other, endpoints)
    first, second = endpoints.urls
    for unapproved in (second.replace('127.0.0.1', '127.0.0.2'), 'http://127.0.0.1:1/reference'):
        assert (await propose(client, sid, [first, unapproved])).status_code == 400
    assert endpoints.requests == []

    response = await propose(client, sid, endpoints.urls)
    assert response.status_code == 200, response.text
    assessment_id = response.json()['id']
    assert await snapshot(client, other) == {'assessment': None, 'previous_reports': []}
    await change(client, other, assessment_id, 'approve', expected=400)
    await change(client, sid, '0' * 32, 'approve', expected=400)
    approved = await change(client, sid, assessment_id, 'approve')
    assert approved['phase'] == 'collecting' and receipt_ids(approved) == [None, None]

    waiting = await start_head(client, sid, first)
    assert endpoints.requests == []
    await authorize_head(client, other, waiting['tool_id'], expected=404)
    await authorize_head(client, sid, '0' * 32, expected=404)
    assert endpoints.requests == []
    await authorize_head(client, sid, waiting['tool_id'], approve=False)
    assert (await asyncio.wait_for(finish(app, sid), 5))['status'] == 'denied'
    assert endpoints.requests == []
    await authorize_head(client, sid, waiting['tool_id'], expected=404)
    assert receipt_ids((await snapshot(client, sid))['assessment']) == [None, None]

    evidence_id = await capture(client, app, sid, first)
    assert endpoints.requests == [('HEAD', '/status')]
    observed = (await snapshot(client, sid))['assessment']
    assert receipt_ids(observed) == [evidence_id, None]
    assert observed['progress'][0]['observation']['scope_event'] == approved['scope_event']
    session = (await client.get(f'/api/sessions/{sid}')).json()
    attestation = next(event for event in session['events'] if event['event_id'] == approved['scope_event'])
    assert attestation['type'] == 'scope_saved'
    events = [event for event in session['events'] if event.get('tool_id') == evidence_id]
    requested = next(event for event in events if event['type'] == 'approval_required')
    started = next(event for event in events if event['type'] == 'tool_started')
    assert attestation['event_id'] < requested['event_id'] < started['event_id']
    assert requested['run_id'] == started['run_id'] and requested['args'] == started['args']
    await change(client, other, assessment_id, 'recommend', expected=400)
    assert await snapshot(client, other) == {'assessment': None, 'previous_reports': []}


async def test_approved_windows_exclude_completed_preapproval_and_paused_receipts(client, app, endpoints):
    sid, assessment_id = await prepare(client, endpoints)
    first, second = endpoints.urls
    await change(client, sid, assessment_id, 'finalize', expected=400)
    before = await capture(client, app, sid, first)
    assert receipt_ids((await snapshot(client, sid))['assessment']) == [None, None]
    opened = await change(client, sid, assessment_id, 'approve')
    assert receipt_ids(opened) == [None, None] and not opened['ready']
    during = await capture(client, app, sid, first)
    paused = await change(client, sid, assessment_id, 'pause')
    assert paused['phase'] == 'paused' and receipt_ids(paused) == [during, None]
    assert paused['windows'][0][1] is not None
    outside = await capture(client, app, sid, second)
    await change(client, sid, assessment_id, 'recommend', expected=400)
    await change(client, sid, assessment_id, 'finalize', expected=400)
    resumed = await change(client, sid, assessment_id, 'resume')
    assert receipt_ids(resumed) == [during, None] and not resumed['ready']
    assert len(resumed['windows']) == 2 and resumed['windows'][1][1] is None

    separate = await client.get(f'/api/sessions/{sid}/defensive-http-review')
    assert separate.status_code == 200, separate.text
    assert {row['evidence_id'] for row in separate.json()['observations']} == {before, during, outside}
    last = await capture(client, app, sid, second)
    collected = (await snapshot(client, sid))['assessment']
    assert collected['ready'] and receipt_ids(collected) == [during, last]
    assert endpoints.requests == [
        ('HEAD', '/status'), ('HEAD', '/status'), ('HEAD', '/reference'), ('HEAD', '/reference'),
    ]


async def test_cancel_closes_windows_and_a_replacement_invalidates_old_assessment_id(client, app, endpoints):
    sid, assessment_id = await prepare(client, endpoints)
    await change(client, sid, assessment_id, 'approve')
    first = await capture(client, app, sid, endpoints.urls[0])
    cancelled = await change(client, sid, assessment_id, 'cancel')
    assert cancelled['phase'] == 'cancelled' and cancelled['windows'][0][1] is not None
    await capture(client, app, sid, endpoints.urls[1])
    stored = (await snapshot(client, sid))['assessment']
    assert receipt_ids(stored) == [first, None] and not stored['ready'] and stored['report'] is None
    for action in ('approve', 'resume', 'recommend', 'finalize'):
        await change(client, sid, assessment_id, action, expected=400)

    replacement = await propose(client, sid, endpoints.urls)
    assert replacement.status_code == 200, replacement.text
    new_id = replacement.json()['id']
    assert new_id != assessment_id
    await change(client, sid, assessment_id, 'approve', expected=400)
    assert (await snapshot(client, sid))['assessment']['id'] == new_id
    assert endpoints.requests == [('HEAD', '/status'), ('HEAD', '/reference')]


async def test_recommendation_rejects_invented_endpoints_and_gap_ids(client, app, endpoints, mock_ollama):
    sid, assessment_id = await prepare(client, endpoints)
    await change(client, sid, assessment_id, 'approve')
    cases = [
        ({'next_endpoint': 999}, 'rejected', None, 2),
        ({'next_endpoint': 2, 'observed_gaps': ['invented']}, 'rejected', None, 2),
        ({'next_endpoint': 2}, 'verified', 2, 1),
    ]
    await change(client, sid, assessment_id, 'recommend', expected=400)
    first = await capture(client, app, sid, endpoints.urls[0])
    for reply, status, target, attempts in cases:
        mock_ollama.replies.extend([{'content': json.dumps(reply)}] * attempts)
        advice = await change(client, sid, assessment_id, 'recommend')
        assert advice['review']['status'] == status and advice['endpoint'] == target
        assert advice['evidence_ids'] == [first, None]
        assert advice['review']['measured_gap_codes'] == ['csp', 'framing']
        assert (await snapshot(client, sid))['assessment']['recommendation'] == advice
    assert len(mock_ollama.requests) == 5
    payload = mock_ollama.requests[-1]
    assert payload['model'] == 'fixture:4b' and not payload.get('tools')
    assert payload['format']['additionalProperties'] is False
    assert json.loads(payload['messages'][1]['content']) == {
        'recorded_endpoints': [{'index': 1, 'endpoint': endpoints.urls[0], 'receipt': first,
                                'http_status': 200, 'gap_codes': ['csp', 'framing']}],
        'pending_endpoints': [{'index': 2, 'endpoint': endpoints.urls[1], 'state': 'pending',
                               'local_listener_observed': False}],
    }
    assert endpoints.requests == [('HEAD', '/status')]


@pytest.mark.parametrize('scope_transition', ['expired', 'changed'])
async def test_finalized_report_keeps_only_measured_findings_and_survives_new_scope(
        client, app, endpoints, mock_ollama, monkeypatch, scope_transition):
    expiry = time.time() + 60
    expires_at = expiry if scope_transition == 'expired' else 'session_end'
    sid, assessment_id = await prepare(client, endpoints, expires_at=expires_at)
    await change(client, sid, assessment_id, 'approve')
    first = await capture(client, app, sid, endpoints.urls[0])
    await change(client, sid, assessment_id, 'finalize', expected=400)
    assert mock_ollama.requests == []
    second = await capture(client, app, sid, endpoints.urls[1])
    mock_ollama.replies.extend([{'content': json.dumps({'priority': ['invented', 'nosniff', 'framing']})}] * 2)
    report = await change(client, sid, assessment_id, 'finalize')
    assert report['id'] == assessment_id and report['model_review']['status'] == 'rejected'
    assert report['priority'] == ['csp', 'framing', 'nosniff']
    assert [(row['evidence_id'], row['url'], row['method']) for row in report['observations']] == [
        (first, endpoints.urls[0], 'HEAD'), (second, endpoints.urls[1], 'HEAD'),
    ]
    assert {row['code']: [(source['url'], source['evidence_id']) for source in row['sources']]
            for row in report['findings']} == {
        'csp': [(endpoints.urls[0], first)],
        'framing': [(endpoints.urls[0], first)],
        'nosniff': [(endpoints.urls[1], second)],
    }
    assert await change(client, sid, assessment_id, 'finalize') == report
    assert len(mock_ollama.requests) == 2
    assert (await snapshot(client, sid))['assessment']['report'] == report
    if scope_transition == 'expired':
        monkeypatch.setattr(scope, 'time', SimpleNamespace(time=lambda: expiry + 1))
    else:
        await attest(client, sid, endpoints, '127.0.0.2')

    historical = (await snapshot(client, sid))['assessment']
    await change(client, sid, assessment_id, 'finalize', expected=400)
    assert endpoints.requests == [('HEAD', '/status'), ('HEAD', '/reference')]
    assert historical['phase'] == 'finalized' and historical['report'] == report
    assert historical['current'] is False and historical['ready'] is False
    assert [(row['url'], row['status']) for row in historical['progress']] == [
        (url, 'completed') for url in endpoints.urls
    ]
    assert receipt_ids(historical) == [first, second]

    await attest(client, sid, endpoints)
    replacement = await propose(client, sid, endpoints.urls)
    assert replacement.status_code == 200, replacement.text
    assert (await snapshot(client, sid))['previous_reports'] == [report]
    assert len(mock_ollama.requests) == 2
    assert endpoints.requests == [('HEAD', '/status'), ('HEAD', '/reference')]


@pytest.mark.parametrize(('outside_phase', 'reopen'), [('planned', 'approve'), ('paused', 'resume')])
async def test_inflight_head_started_outside_collection_cannot_enter_new_window(client, app, endpoints, outside_phase, reopen):
    sid, assessment_id = await prepare(client, endpoints)
    first = None
    if outside_phase == 'paused':
        await change(client, sid, assessment_id, 'approve')
        first = await capture(client, app, sid, endpoints.urls[0])
        await change(client, sid, assessment_id, 'pause')
    assert (await snapshot(client, sid))['assessment']['phase'] == outside_phase

    endpoints.received.clear()
    endpoints.respond.clear()
    try:
        waiting = await start_head(client, sid, endpoints.urls[1])
        await authorize_head(client, sid, waiting['tool_id'])
        await asyncio.wait_for(endpoints.received.wait(), 5)
        assert endpoints.requests[-1] == ('HEAD', '/reference')
        assert (await snapshot(client, sid))['assessment']['phase'] == outside_phase
        reopened = await change(client, sid, assessment_id, reopen)
        assert receipt_ids(reopened) == [first, None]
    finally:
        endpoints.respond.set()

    assert (await asyncio.wait_for(finish(app, sid), 5))['status'] == 'completed'
    fresh = (await snapshot(client, sid))['assessment']
    if outside_phase == 'paused':
        finalized = await client.post(f'{assessment_path(sid)}/finalize', json={'assessment_id': assessment_id})
        assert finalized.status_code == 400, (
            f'Expected finalization to reject the paused capture {waiting["tool_id"]}, '
            f'got status {finalized.status_code} with assessment receipts {receipt_ids(fresh)}'
        )
    assert receipt_ids(fresh) == [first, None], 'a HEAD dispatched outside collection entered the new window'
    assert not fresh['ready']


async def test_renewal_requires_equivalent_scope_and_retains_evidence(client, app, endpoints):
    sid, oid = await prepare(client, endpoints)
    await change(client, sid, oid, 'approve')
    receipt = await capture(client, app, sid, endpoints.urls[0])
    await change(client, sid, oid, 'pause')
    await attest(client, sid, endpoints, '127.0.0.0/24')
    await change(client, sid, oid, 'renew', expected=400)
    historical = (await snapshot(client, sid))['assessment']
    assert not historical['current']
    assert historical['services'][0]['evidence_ids'] == [receipt]
    await attest(client, sid, endpoints)
    renewed = await change(client, sid, oid, 'renew')
    assert renewed['phase'] == 'paused' and receipt_ids(renewed) == [receipt, None]
    await change(client, sid, oid, 'resume')
    assert endpoints.requests == [('HEAD', '/status')]


async def test_listener_inventory_requires_current_approved_loopback_scope(client, app, endpoints):
    sid, oid = await prepare(client, endpoints)
    await change(client, sid, oid, 'listeners', expected=400)
    await change(client, sid, oid, 'approve')
    receipt = await change(client, sid, oid, 'listeners')
    assert receipt['ok'] and receipt['ports'] == [endpoints.port]
    assert not endpoints.requests
    await change(client, sid, oid, 'pause')
    await change(client, sid, oid, 'listeners', expected=400)
    await attest(client, sid, endpoints, '127.0.0.0/24')
    await change(client, sid, oid, 'listeners', expected=400)
    assert not endpoints.requests


async def test_discovery_first_plan_requires_receipt_and_explicit_endpoint_selection(client, endpoints):
    sid = await new(client)
    await attest(client, sid, endpoints)
    plan = await propose(client, sid, [])
    oid = plan.json()['id']
    await change(client, sid, oid, 'approve', expected=400)
    await change(client, sid, oid, 'finalize', expected=400)
    submit = assessment_path(sid) + '/approve-listeners'
    body = {'assessment_id': oid, 'endpoints': endpoints.urls}
    assert (await client.post(submit, json=body)).status_code == 400
    assert (await change(client, sid, oid, 'listeners'))['ports'] == [endpoints.port]
    await attest(client, sid, endpoints)
    await change(client, sid, oid, 'renew')
    assert (await client.post(submit, json=body)).status_code == 400
    await change(client, sid, oid, 'listeners')
    assert (await client.post(submit, json=body)).is_success
    assert (await client.post(submit, json=body)).status_code == 400
    assert not endpoints.requests


@pytest.mark.parametrize('first_reply', ['{ incomplete', '{"next_endpoint":999}'])
async def test_invalid_recommendation_is_retried_once_without_dispatch(client, app, endpoints, mock_ollama, first_reply):
    sid, oid = await prepare(client, endpoints)
    await change(client, sid, oid, 'approve')
    receipt = await capture(client, app, sid, endpoints.urls[0])
    mock_ollama.replies.extend([
        {'content': first_reply},
        {'content': json.dumps({'next_endpoint': 2})},
    ])
    advice = await change(client, sid, oid, 'recommend')
    assert advice['review']['status'] == 'verified'
    assert advice['review']['attempts'] == 2
    assert advice['evidence_ids'] == [receipt, None]
    assert endpoints.requests == [('HEAD', '/status')]
