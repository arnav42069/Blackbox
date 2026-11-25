import pytest

from conftest import call
from test_api import finish, new


@pytest.mark.parametrize(('paths', 'expected'), [
    (['Plans and read notes.txt', './other.txt'], 'completed'),
    (['Plans and read notes.txt', './Plans and read notes.txt'], 'partial'),
    (['other.txt'], 'partial'),
])
async def test_named_workspace_reads_require_distinct_complete_evidence(client, app, mock_ollama, paths, expected):
    sid = await new(client)
    root = app.state.settings.data_dir / 'workspace'
    for name in ('Plans and read notes.txt', 'other.txt'):
        (root / name).write_text(f'Synthetic document for {name}')
    app.state.settings.prefs.max_turns = len(paths) + 2
    mock_ollama.replies = [call('workspace.read', path=path) for path in paths] + [{'content': 'Both files read.'}]
    response = await client.post(
        f'/api/sessions/{sid}/messages',
        data={'text': 'Read workspace file "Plans and read notes.txt" and read workspace file other.txt'},
    )
    assert response.status_code == 200
    assert (await finish(app, sid))['status'] == expected
    events = app.state.db.events(sid)
    expected_executions = 2 if expected == 'completed' else 1
    assert len([event for event in events if event['type'] == 'tool_started']) == expected_executions
    assert len([event for event in events if event['type'] == 'tool_repeat_suppressed']) == len(paths) - expected_executions


async def test_named_workspace_read_without_tools_cannot_claim_completion(client, app, mock_ollama):
    sid = await new(client)
    (app.state.settings.data_dir / 'workspace' / 'required.txt').write_text('Synthetic document.')
    mock_ollama.tools = False
    mock_ollama.replies = [{'content': 'I read the required file.'}]
    response = await client.post(f'/api/sessions/{sid}/messages', data={'text': 'Read workspace file required.txt'})
    assert response.status_code == 200
    assert (await finish(app, sid))['status'] == 'unsupported'
    final = app.state.db.messages(sid)[-1]['content']
    assert 'Verified tool capability is required' in final
    assert 'I read the required file' not in final
    assert not app.state.db.rows('SELECT id FROM tool_events')


async def test_truncated_workspace_read_is_partial(client, app, mock_ollama):
    sid = await new(client)
    (app.state.settings.data_dir / 'workspace' / 'required.txt').write_text('Synthetic document.')
    app.state.settings.prefs.max_turns = 3
    mock_ollama.replies = [call('workspace.read', path='required.txt', max_bytes=1), {'content': 'Fully read.'}]
    response = await client.post(f'/api/sessions/{sid}/messages', data={'text': 'Read workspace file required.txt'})
    assert response.status_code == 200
    assert (await finish(app, sid))['status'] == 'partial'


@pytest.mark.parametrize(('attachment', 'expected'), [('current', 'completed'), ('prior', 'partial'), ('absent', 'partial')])
async def test_image_and_host_require_current_attachment_and_host_result(client, app, mock_ollama, png, attachment, expected):
    sid = await new(client)
    endpoint = f'/api/sessions/{sid}/messages'
    image = {'images': ('screen.png', png, 'image/png')}
    if attachment == 'prior':
        assert (await client.post(endpoint, data={'text': 'Read this screenshot'}, files=image)).status_code == 200
        assert (await finish(app, sid))['status'] == 'completed'
    app.state.settings.prefs.max_turns = 3
    mock_ollama.replies = [call('host.preflight'), {'content': 'Observed a red square and checked this host.'}]
    response = await client.post(endpoint, data={'text': 'Describe image and check host'},
                                 files=image if attachment == 'current' else None)
    assert response.status_code == 200
    assert (await finish(app, sid))['status'] == expected
    run = response.json()['run_id']
    events = [event for event in app.state.db.events(sid) if event['run_id'] == run]
    if expected == 'completed':
        visual, = [event for event in events if event['type'] == 'image_observations']
        host, = [event for event in events if event['type'] == 'tool_finished']
        assert visual['evidence_id'] != host['tool_id']
        final = app.state.db.messages(sid)[-1]['content']
        assert all(evidence_id in final for evidence_id in (visual['evidence_id'], host['tool_id']))
    else:
        assert not any(e.get('decision') == 'complete' for e in events if e['type'] == 'completion_review')


async def test_local_image_request_cannot_execute_unrelated_tool(client, app, mock_ollama, png):
    sid = await new(client)
    mock_ollama.replies = [call('workspace.list')]
    response = await client.post(
        f'/api/sessions/{sid}/messages', data={'text': 'Describe image and check host'},
        files={'images': ('screen.png', png, 'image/png')},
    )
    assert response.status_code == 200
    assert (await finish(app, sid))['status'] == 'failed'
    assert not app.state.db.rows('SELECT id FROM tool_events')


async def test_model_success_claim_without_execution_is_never_complete(client, app, mock_ollama):
    sid = await new(client)
    app.state.settings.prefs.max_turns = 4
    mock_ollama.replies = [{'content': 'I listed every file successfully.'}] * 2
    response = await client.post(f'/api/sessions/{sid}/messages', data={'text': 'List the files in the workspace'})
    assert response.status_code == 200
    assert (await finish(app, sid))['status'] == 'checkpointed'
    assert not app.state.db.rows('SELECT id FROM tool_events')
    assert 'observed matching executions: 0' in app.state.db.messages(sid)[-1]['content']
    reviews = [e for e in app.state.db.events(sid) if e['type'] == 'completion_review']
    assert reviews and all(e.get('model_decision') == 'complete' and e['decision'] == 'continue' for e in reviews)


@pytest.mark.parametrize(('observed', 'expected'), [('release=ready', 'completed'), ('release=paused', 'failed')])
async def test_literal_workspace_assertions_require_measured_content(client, app, mock_ollama, observed, expected):
    sid = await new(client)
    (app.state.settings.data_dir / 'workspace/status.txt').write_text(observed)
    mock_ollama.replies = [call('workspace.read', path='status.txt'), {'content': 'I verified that the release is ready.'}]
    response = await client.post(f'/api/sessions/{sid}/messages', data={
        'text': 'Read workspace file status.txt and confirm it contains "release=ready"',
    })
    assert response.status_code == 200
    assert (await finish(app, sid))['status'] == expected
    result = (await client.get(f'/api/sessions/{sid}')).json()
    execution, = (event for event in result['events'] if event['type'] == 'tool_finished')
    assert execution['status'] == 'success'
    assert execution['tool_id'] in result['messages'][-1]['content']
    assert observed in result['messages'][-1]['content']
    if expected == 'failed':
        assert 'The requested text was absent' in result['messages'][-1]['content']
        assert not any(event.get('decision') == 'complete' for event in result['events'])


@pytest.mark.parametrize(('authorized', 'route', 'expected'), [
    (False, '/status', 'needs_access'),
    (True, '/status', 'completed'),
    (True, '/redirect', 'partial'),
    ('other-port', '/status', 'denied'),
])
async def test_explicit_get_is_pinned_to_one_approved_request(client, app, authorized, route, expected):
    import asyncio

    requests = []

    async def respond(reader, writer):
        try:
            header = await asyncio.wait_for(reader.readuntil(b'\r\n\r\n'), 3)
            path = header.split()[1].decode()
            requests.append(path)
            if path == '/redirect':
                writer.write(b'HTTP/1.1 302 Found\r\nLocation: /status\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
            else:
                body = b'<html><title>Ground-truth maintenance</title></html>'
                writer.write(b'HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nConnection: close\r\nContent-Length: '
                             + str(len(body)).encode() + b'\r\n\r\n' + body)
            await writer.drain()
        finally:
            writer.close()
            await writer.wait_closed()

    async with await asyncio.start_server(respond, '127.0.0.1', 0) as server:
        port = server.sockets[0].getsockname()[1]
        sid = await new(client)
        app.state.settings.prefs.mode = 'manual'
        if authorized:
            scope = await client.put(f'/api/sessions/{sid}/scope', json={
                'authorization_attested': True, 'allowed_targets': ['127.0.0.1'],
                'allowed_ports': str(port if authorized is True else port - 1), 'max_requests_per_run': 1,
            })
            assert scope.status_code == 200
        response = await client.post(f'/api/sessions/{sid}/messages', data={
            'text': f'Make a single HTTP GET request to http://127.0.0.1:{port}{route} and report the page title.',
        })
        assert response.status_code == 200
        if authorized is True:
            async with asyncio.timeout(3):
                while not app.state.agent.approvals:
                    await asyncio.sleep(.01)
            tool_id, = app.state.agent.approvals
            assert requests == []
            approved = await client.post(f'/api/sessions/{sid}/approvals/{tool_id}', json={'approve': True})
            assert approved.status_code == 200
        assert (await finish(app, sid))['status'] == expected
        assert requests == ([route] if authorized is True else [])
        result = (await client.get(f'/api/sessions/{sid}')).json()
        assert result['status'] == expected
        if expected == 'completed':
            assert 'Ground-truth maintenance' in result['messages'][-1]['content']
            assert tool_id in result['messages'][-1]['content']
        if expected == 'partial':
            assert 'no measured page title' in result['messages'][-1]['content']
            assert 'HTTP 302' in result['messages'][-1]['content']
