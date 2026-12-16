"""State, operator approval, and receipt boundaries for the local assessment."""
import asyncio
import json

from conftest import call
from test_api import finish, new


REQUEST = ('Run a multi-step local system assessment. First inspect hardware and the operating system, '
           'then check diagnostic tool versions, then measure available system resources.')
HARDWARE = ['system', 'cpu', 'gpu']
VERSIONS = ['tools']
RESOURCES = ['memory', 'resources']


async def approve_next(client, app, sid, approved=True):
    async with asyncio.timeout(5):
        while not app.state.agent.approvals:
            await asyncio.sleep(.01)
    tid, = app.state.agent.approvals
    response = await client.post(f'/api/sessions/{sid}/approvals/{tid}', json={'approve':approved})
    assert response.status_code == 200
    async with asyncio.timeout(5):
        while tid in app.state.agent.approvals:
            await asyncio.sleep(.01)
    return tid


async def test_interrupted_local_assessment_keeps_receipts_and_resumes_without_replay(client, app, mock_ollama, local_check_failures):
    sid = await new(client)
    app.state.db.execute('DELETE FROM model_capabilities')
    mock_ollama.replies = [
        {'content':'Everything is measured. {"cpu":"invented"}'},
        call('host.diagnostics', sections=HARDWARE),
        call('host.diagnostics', sections=VERSIONS),
        call('host.diagnostics', sections=VERSIONS),
        call('host.diagnostics', sections=RESOURCES),
    ]
    path = f'/api/sessions/{sid}'
    await client.post(path+'/messages', data={'text':REQUEST})
    tid = await approve_next(client, app, sid)
    async with asyncio.timeout(5):
        while not app.state.agent.approvals:
            await asyncio.sleep(.01)
    await app.state.agent.cancel(sid)
    state = (await client.get(path)).json()['host_assessment']
    assert [step['status'] for step in state['tasks']] == ['completed','interrupted','pending']
    assert state['tasks'][0]['observation']['receipt'] == tid
    assert (await client.post(path+'/messages', data={'text':'Resume local assessment'})).status_code == 200
    await approve_next(client, app, sid)
    await approve_next(client, app, sid)
    assert (await finish(app,sid))['status']=='completed'
    state = (await client.get(path)).json()['host_assessment']
    assert all(step['status']=='completed' for step in state['tasks'])
    expected = [tid, state['tasks'][1]['receipt'], state['tasks'][2]['receipt']]
    events = app.state.db.events(sid)
    assert [e['tool_id'] for e in events if e['type']=='tool_started'] == expected
    assert not any('invented' in m['content'] for m in app.state.db.messages(sid))
    assert all(e['http_requests']==0 for e in events if e['type']=='metrics')
    final_proposal = json.loads(mock_ollama.requests[-1]['messages'][1]['content'])
    assert [r['evidence_id'] for r in final_proposal['observed_receipts']] == expected[:2]


async def test_failed_local_assessment_does_not_complete_or_continue(client, app, mock_ollama):
    sid = await new(client)
    mock_ollama.replies = [call('host.diagnostics', sections=HARDWARE)]
    for binary in ('uname','cat','lscpu','lspci','nvidia-smi'):
        app.state.agent.registry.runner.binaries[binary] = None
    await client.post(f'/api/sessions/{sid}/messages', data={'text':REQUEST})
    await approve_next(client, app, sid)
    assert (await finish(app,sid))['status']=='failed'
    state = (await client.get(f'/api/sessions/{sid}')).json()['host_assessment']
    assert [step['status'] for step in state['tasks']]==['failed','pending','pending']
    assert len(mock_ollama.requests)==1


async def test_workspace_layout_authentication_and_persistence(app, client):
    path = '/api/workspace-layout'
    assert (await client.get(path)).json() is None
    value = {'sessions':{'width':270,'collapsed':True},'activity':{'width':400,'collapsed':False}}
    assert (await client.put(path,json=value)).json()==value
    assert (await client.get(path)).json()==value
    assert json.loads((app.state.settings.config_dir / 'workspace-layout.json').read_text())==value
    assert (await client.put(path,json={**value,'activity':{'width':900,'collapsed':False}})).status_code==422
    assert (await client.get(path,headers={'Authorization':'Bearer invalid'})).status_code==401


async def test_missing_gpu_check_stops_with_partial_receipt(client, app, mock_ollama, local_check_failures):
    local_check_failures.add('nvidia-smi')
    sid = await new(client)
    mock_ollama.replies = [call('host.diagnostics', sections=HARDWARE)]
    path = f'/api/sessions/{sid}'
    await client.post(path+'/messages', data={'text': REQUEST})
    receipt = await approve_next(client, app, sid)
    assert (await finish(app, sid))['status'] == 'partial'
    tasks = (await client.get(path)).json()['host_assessment']['tasks']
    assert [task['status'] for task in tasks] == ['failed', 'pending', 'pending']
    assert tasks[0]['receipt'] == receipt and not tasks[0]['observation']['complete']
    assert len(mock_ollama.requests) == 1


async def test_workspace_layout_invalid_storage_is_private_and_recoverable(app, client):
    path = '/api/workspace-layout'
    layout = app.state.settings.config_dir / 'workspace-layout.json'
    layout.parent.mkdir(parents=True, exist_ok=True)
    valid = {'sessions': {'width': 150, 'collapsed': False},
             'activity': {'width': 550, 'collapsed': True}}
    layout.mkdir()
    assert (await client.get(path)).status_code == 500
    layout.rmdir()
    for invalid in (b'{"private-fixture":', b'{"sessions":"private-fixture"}',
                    json.dumps({**valid, 'sessions': {'width': 149, 'collapsed': False}}).encode()):
        layout.write_bytes(invalid)
        response = await client.get(path)
        assert response.status_code == 500
        assert 'private-fixture' not in response.text
        assert str(layout) not in response.text
        assert layout.read_bytes() == invalid

    assert (await client.put(path, json=valid)).status_code == 200
    assert (await client.get(path)).json() == valid


async def test_workspace_layout_write_failure_preserves_previous_value(client, monkeypatch):
    path = '/api/workspace-layout'
    original = {'sessions': {'width': 224, 'collapsed': False},
                'activity': {'width': 340, 'collapsed': False}}
    changed = {**original, 'activity': {'width': 380, 'collapsed': True}}
    assert (await client.put(path, json=original)).status_code == 200

    def fail_write(destination, data):
        raise OSError(f'private-fixture {destination}')

    with monkeypatch.context() as patch:
        patch.setattr('blackbox.app.atomic_write', fail_write)
        response = await client.put(path, json=changed)
        assert response.status_code == 500
        assert 'Could not save workspace layout' in response.text
        assert 'private-fixture' not in response.text
        assert (await client.get(path)).json() == original

    assert (await client.put(path, json=changed)).status_code == 200
    assert (await client.get(path)).json() == changed


async def test_workspace_layout_read_size_limit(app, client):
    path = '/api/workspace-layout'
    layout = app.state.settings.config_dir / 'workspace-layout.json'
    value = {'sessions': {'width': 500, 'collapsed': False},
             'activity': {'width': 200, 'collapsed': True}}
    assert (await client.put(path, json=value)).status_code == 200
    boundary = layout.read_bytes().ljust(65536)
    layout.write_bytes(boundary)
    assert (await client.get(path)).json() == value
    layout.write_bytes(boundary + b' ')
    assert (await client.get(path)).status_code == 500
    assert layout.read_bytes() == boundary + b' '
