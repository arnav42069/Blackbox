import json

from blackbox.settings import Settings
from test_api import finish, new
from test_host_assessment import approve_next


async def test_ez_setting_is_persistent_and_does_not_change_other_preferences(client, app):
    config = (await client.get('/api/config')).json()
    assert config['ez'] is False
    assert (await client.patch('/api/config/ez', json={'enabled': 'true'})).status_code == 400
    changed = (await client.patch('/api/config/ez', json={'enabled': True})).json()
    assert changed == {**config, 'ez': True}
    settings = app.state.settings
    loaded = Settings(data_dir=settings.data_dir, config_dir=settings.config_dir)
    loaded.prepare()
    assert loaded.prefs.model_dump() == changed
    assert (await client.patch('/api/config/ez', json={'enabled': False})).json() == config


async def test_ez_workspace_reads_require_actual_evidence(client, app, mock_ollama):
    sid = await new(client)
    await client.patch('/api/config/ez', json={'enabled': True})
    root = app.state.settings.data_dir / 'workspace'
    (root / 'first.txt').write_text('observed marker\n')
    route = f'/api/sessions/{sid}'
    await client.post(route+'/messages', data={'text': 'Read workspace first.txt and verify it contains "observed marker".'})
    result = await finish(app, sid)
    assert result['status'] == 'completed'
    rows = (await client.get(route+'/tool-events')).json()
    assert len(rows) == 1 and rows[0]['status'] == 'success'
    assert json.loads(rows[0]['output_json'])['stdout'] == 'observed marker\n'
    await client.post(route+'/messages', data={'text': 'Read workspace first.txt and verify it contains "invented marker".'})
    assert (await finish(app, sid))['status'] == 'failed'
    assert mock_ollama.requests == []


async def test_ez_never_dispatches_inferred_external_target_or_marks_chat_as_objective(client, app, mock_ollama):
    sid = await new(client)
    await client.patch('/api/config/ez', json={'enabled': True})
    route = f'/api/sessions/{sid}'
    await client.post(route+'/messages', data={'text': 'Inspect https://example.invalid/'})
    assert (await finish(app, sid))['status'] == 'unsupported'
    assert not mock_ollama.requests
    mock_ollama.replies = [{'content': 'I discovered the answer.'}]
    await client.post(route+'/messages', data={'text': 'What is an evidence receipt?'})
    assert (await finish(app, sid))['status'] == 'answered'
    assert (await client.get(route+'/tool-events')).json() == []


async def test_ez_host_diagnostic_preserves_manual_approval_without_native_tools(client, app, mock_ollama):
    mock_ollama.tools = False
    sid = await new(client)
    await client.patch('/api/config/ez', json={'enabled': True})
    route = f'/api/sessions/{sid}'
    await client.post(route+'/messages', data={'text': 'Run local diagnostics for memory.'})
    await approve_next(client, app, sid, approved=False)
    assert (await finish(app, sid))['status'] == 'denied'
    assert mock_ollama.requests == []
    row, = (await client.get(route+'/tool-events')).json()
    assert row['approval_source'] == 'manual' and row['approved'] == 0
    assert not any(e['type']=='tool_started' for e in app.state.db.events(sid))


async def test_workspace_plans_can_use_bounded_plain_json_fallback(client, app, monkeypatch):
    from blackbox.core.ollama_client import _ProviderHTTPError

    sid = await new(client)
    formats = []

    async def chat(model, messages, *, response_format, temperature):
        formats.append(response_format)
        if len(formats) == 1:
            raise _ProviderHTTPError(400, 'model does not support format')
        return {'message': {'content': json.dumps({
            'intent': 'Read a named file',
            'tasks': [{'id': 'read', 'action': 'read', 'path': 'fixture.txt', 'expected': 'readable'}],
        })}}

    monkeypatch.setattr(app.state.workspace_objectives.ollama, 'chat', chat)
    route = f'/api/sessions/{sid}/workspace-objective'
    response = await client.post(route+'/plan', json={'instruction': 'Read fixture.txt'})
    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan['can_run'] and plan['actions'] == []
    assert formats[0]['properties'] and formats[1] is None and len(formats) == 2


async def test_ez_resume_keeps_completed_receipt_without_model_proposals(client, app, mock_ollama, local_check_failures):
    import asyncio

    from test_host_assessment import REQUEST

    mock_ollama.tools = False
    sid = await new(client)
    await client.patch('/api/config/ez', json={'enabled': True})
    route = f'/api/sessions/{sid}'
    await client.post(route+'/messages', data={'text': REQUEST})
    first = await approve_next(client, app, sid)
    async with asyncio.timeout(5):
        while not app.state.agent.approvals:
            await asyncio.sleep(.01)
    await app.state.agent.cancel(sid)
    saved = (await client.get(route)).json()['host_assessment']
    assert saved['status'] == 'interrupted'
    assert saved['tasks'][0]['observation']['receipt'] == first
    assert (await client.post(route+'/messages', data={'text': 'Resume local assessment'})).status_code == 200
    second = await approve_next(client, app, sid)
    third = await approve_next(client, app, sid)
    assert (await finish(app, sid))['status'] == 'completed'
    assert [e['tool_id'] for e in app.state.db.events(sid) if e['type']=='tool_started'] == [first, second, third]
    assert not mock_ollama.requests


async def test_ez_surfaces_saved_exact_target_without_granting_or_dispatching(client, app, mock_ollama):
    sid = await new(client)
    await client.patch('/api/config/ez', json={'enabled': True})
    route = f'/api/sessions/{sid}'
    approved = await client.put(route+'/scope', json={
        'authorization_attested': True, 'allowed_targets': ['127.0.0.1'], 'allowed_ports': '8080',
    })
    assert approved.status_code == 200
    for port, phrase in [(8080, 'matches an exact entry'), (8081, 'does not grant permission')]:
        await client.post(route+'/messages', data={'text': f'Inspect http://127.0.0.1:{port}/'})
        assert (await finish(app, sid))['status'] == 'unsupported'
        event = [e for e in app.state.db.events(sid) if e['type']=='ez_target_blocked'][-1]
        assert phrase in event['reason']
    assert (await client.get(route+'/tool-events')).json() == []
    assert not mock_ollama.requests


async def test_ez_workspace_resume_skips_verified_reads_and_is_session_local(client, app, mock_ollama):
    import asyncio

    sid, other = await new(client), await new(client)
    await client.patch('/api/config/ez', json={'enabled': True})
    app.state.settings.prefs.mode = 'manual'
    root = app.state.settings.data_dir / 'workspace'
    (root/'first.txt').write_text('measured first\n')
    (root/'second.txt').write_text('measured second\n')
    route = f'/api/sessions/{sid}'
    await client.post(route+'/messages', data={'text':'Read workspace first.txt then read workspace second.txt.'})
    first = await approve_next(client, app, sid)
    async with asyncio.timeout(5):
        while not app.state.agent.approvals:
            await asyncio.sleep(.01)
    await app.state.agent.cancel(sid)
    state = json.loads(app.state.db.one(
        'SELECT payload_json FROM ez_workspace_read_state WHERE session_id=?',(sid,))['payload_json'])
    assert state['receipts'] == {'first.txt':first} and state['spent'] == 2

    await client.post(f'/api/sessions/{other}/messages', data={'text':'Resume workspace reads'})
    assert (await finish(app, other))['status'] == 'unsupported'
    await client.post(route+'/messages', data={'text':'Resume workspace reads'})
    second = await approve_next(client, app, sid)
    assert (await finish(app, sid))['status'] == 'completed'
    started = [e['tool_id'] for e in app.state.db.events(sid) if e['type']=='tool_started']
    assert started == [first, second]
    review = [e for e in app.state.db.events(sid) if e['type']=='completion_review'][-1]
    assert review['evidence_ids'] == [first,second]
    assert not mock_ollama.requests
