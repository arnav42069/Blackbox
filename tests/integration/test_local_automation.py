import json

import pytest

from conftest import call
from test_api import new


async def test_workspace_proposal_requires_exact_approval_and_persists_evidence(client, app, mock_ollama):
    sid = await new(client)
    other = await new(client)
    (app.state.settings.data_dir / 'workspace' / 'fixture.txt').write_text('release=paused\n')
    mock_ollama.replies = [{'content': json.dumps({
        'intent': 'Check the release marker',
        'tasks': [{'id': 'read', 'action': 'read', 'path': 'fixture.txt', 'expected': 'contains', 'value': 'release=ready'}],
    })}]
    route = f'/api/sessions/{sid}/workspace-objective'
    proposed = (await client.post(route + '/plan', json={'instruction': 'Confirm fixture.txt contains release=ready'})).json()
    assert proposed['actions'] == [] and proposed['can_run']
    approval = {'objective_id': proposed['id'], 'revision': proposed['revision']}
    wrong = await client.post(f'/api/sessions/{other}/workspace-objective/run', json=approval)
    assert wrong.status_code == 400
    accepted = await client.post(route + '/run', json=approval)
    assert accepted.status_code == 202
    await app.state.workspace_objectives.active[sid]
    snapshot = (await client.get(route)).json()
    assert snapshot['state']['status'] == 'failed'
    evidence, = snapshot['actions']
    assert evidence['observation']['text'] == 'release=paused\n'
    assert snapshot['state']['tasks'][0]['evidence_id'] == evidence['id']
    stale = await client.post(route + '/run', json=approval)
    assert stale.status_code == 400


async def test_command_proposal_repair_exact_approval_and_recorded_results(client, app, mock_ollama):
    sid = await new(client)
    wrong_sid = await new(client)
    invalid = call('diagnostics.run_command', command='echo marker')
    valid = call('diagnostics.run_command', command='echo', text='marker')
    mock_ollama.replies = [invalid, valid, {'content': '{"count":1,"statuses":["success"],"echo":"marker"}'}]
    route = f'/api/sessions/{sid}/diagnostics'
    response = await client.post(route + '/plan', json={'instruction': 'Echo marker'})
    assert response.status_code == 200, response.text
    plan = response.json()
    assert plan['status'] == 'proposed' and plan['planning_turns'] == 2
    assert plan['commands'] == [{'command': 'echo', 'text': 'marker'}]
    assert plan['results'] == []
    approval = {'run_id': plan['id'], 'revision': plan['revision']}
    unapproved = await client.post(f'/api/sessions/{wrong_sid}/diagnostics/run', json=approval)
    assert unapproved.status_code == 400
    assert (await client.post(route + '/run', json=approval)).status_code == 202
    await app.state.command_sessions.active[sid]
    snapshot = (await client.get(route)).json()
    result, = snapshot['results']
    assert result['stdout'] == 'marker\n' and result['stderr'] == ''
    assert result['exit_code'] == 0 and snapshot['review']['verified']
    assert all(req['options']['temperature'] == 0 for req in mock_ollama.requests)
    events = [item for item in app.state.db.events(sid) if item.get('diagnostic_id') == plan['id']]
    types = [item['type'] for item in events]
    assert types.index('diagnostic_started') < types.index('diagnostic_output') < types.index('diagnostic_result')
    assert (await client.post(route + '/run', json=approval)).status_code == 400


@pytest.mark.parametrize('summary', ['broken JSON', '{"count":1,"statuses":["success"],"echo":"unobserved"}'])
async def test_successful_process_with_unverified_review_is_partial(client, app, mock_ollama, summary):
    sid = await new(client)
    route = f'/api/sessions/{sid}/diagnostics'
    mock_ollama.replies = [call('diagnostics.run_command', command='echo', text='measured'), {'content': summary}]
    plan = (await client.post(route + '/plan', json={'instruction': 'Echo measured and summarize the result'})).json()
    approval = {'run_id': plan['id'], 'revision': plan['revision']}
    assert (await client.post(route + '/run', json=approval)).status_code == 202
    await app.state.command_sessions.active[sid]
    snapshot = (await client.get(route)).json()
    receipt, = snapshot['results']
    assert receipt['stdout'] == 'measured\n' and receipt['exit_code'] == 0
    assert snapshot['review']['verified'] is False
    assert snapshot['status'] == 'partial'
    assert (await client.post(route + '/run', json=approval)).status_code == 400


async def test_workspace_pause_and_resume_preserve_finished_actions(client, app, mock_ollama, monkeypatch):
    import asyncio

    sid = await new(client)
    root = app.state.settings.data_dir / 'workspace'
    for name in ('first.txt', 'second.txt'):
        (root / name).write_text(name + '\n')
    mock_ollama.replies = [{'content': json.dumps({
        'intent': 'Read both files',
        'tasks': [
            {'id': 'first', 'action': 'read', 'path': 'first.txt', 'expected': 'readable'},
            {'id': 'second', 'action': 'read', 'path': 'second.txt', 'expected': 'readable', 'depends_on': ['first']},
        ],
    })}]
    service = app.state.workspace_objectives
    dispatch = service._execute
    entered, settle = asyncio.Event(), asyncio.Event()

    async def gated(task):
        if task['id'] == 'first':
            entered.set()
            await settle.wait()
        return await dispatch(task)

    monkeypatch.setattr(service, '_execute', gated)
    route = f'/api/sessions/{sid}/workspace-objective'
    plan = (await client.post(route + '/plan', json={'instruction': 'Read first.txt and then second.txt'})).json()
    approval = {'objective_id': plan['id'], 'revision': plan['revision']}
    assert (await client.post(route + '/run', json=approval)).status_code == 202
    active = service.active[sid]
    await asyncio.wait_for(entered.wait(), 1)
    assert (await client.post(route + '/pause', json={'objective_id': plan['id']})).status_code == 200
    assert (await client.get(route)).json()['pause_requested']
    settle.set()
    await active
    paused = (await client.get(route)).json()
    assert paused['state']['status'] == 'paused'
    first, = paused['actions']
    assert first['task_id'] == 'first' and first['status'] == 'observed'
    assert (await client.post(route + '/run', json=approval)).status_code == 400
    approval['revision'] = paused['revision']
    assert (await client.post(route + '/run', json=approval)).status_code == 202
    await service.active[sid]
    final = (await client.get(route)).json()
    assert final['state']['status'] == 'completed'
    assert [action['path'] for action in final['actions']] == ['first.txt', 'second.txt']
    assert final['actions'][0]['id'] == first['id']


async def test_workspace_cancel_keeps_record_and_prevents_resume(client, app, mock_ollama):
    sid = await new(client)
    mock_ollama.replies = [{'content': json.dumps({
        'intent': 'Read notes',
        'tasks': [{'id': 'read', 'action': 'read', 'path': 'notes.txt', 'expected': 'readable'}],
    })}]
    route = f'/api/sessions/{sid}/workspace-objective'
    plan = (await client.post(route + '/plan', json={'instruction': 'Read notes.txt'})).json()
    assert (await client.post(route + '/cancel', json={'objective_id': '0' * 32})).status_code == 400
    assert (await client.post(route + '/cancel', json={'objective_id': plan['id']})).status_code == 200
    final = (await client.get(route)).json()
    assert final['state']['status'] == 'cancelled' and not final['can_run']
    assert not final['actions']
    assert final['state']['original'] == 'Read notes.txt'
    response = await client.post(route + '/run', json={'objective_id': plan['id'], 'revision': final['revision']})
    assert response.status_code == 400


async def test_diagnostic_input_receipt_must_be_earlier_in_same_approved_run(client, app, mock_ollama):
    sid = await new(client)
    route = f'/api/sessions/{sid}/diagnostics'
    dependent = call('diagnostics.run_command', command='echo_result')
    # A previous successful run cannot supply input to a new proposal.
    mock_ollama.replies = [call('diagnostics.run_command', command='pwd'), {'content': '{}'}]
    plan = (await client.post(route + '/plan', json={'instruction': 'pwd'})).json()
    assert (await client.post(route + '/run', json={'run_id': plan['id'], 'revision': plan['revision']})).status_code == 202
    await app.state.command_sessions.active[sid]
    mock_ollama.replies = [dependent, dependent]
    invalid = await client.post(route + '/plan', json={'instruction': 'Echo a preceding receipt'})
    assert invalid.status_code == 400
    assert (await client.get(route)).json()['id'] == plan['id']
    assert sum(e['type'] == 'diagnostic_started' for e in app.state.db.events(sid)) == 1
