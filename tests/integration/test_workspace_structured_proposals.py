from unittest.mock import AsyncMock

import pytest

from blackbox.core.ollama_client import _ProviderHTTPError
from blackbox.core.structured_output import (
    InvalidStructuredOutput, decode_structured_response, request_structured_output,
)
from blackbox.core.workspace_objective_graph import PlanProposal
from test_api import new


PLAN = '{"intent":"Read note","tasks":[{"id":"read","action":"read","path":"note.txt","expected":"readable"}]}'


@pytest.mark.parametrize('content', [
    PLAN.replace('"intent":"Read note"', '"intent":"Read note","intent":"Untrusted replacement"'),
    PLAN.replace('"path":"note.txt"', '"path":"note.txt","path":"other.txt"'),
    *[PLAN.replace('"Read note"', constant) for constant in ('NaN', 'Infinity', '-Infinity', '1e9999')],
    PLAN.replace('"readable"', '"listed"'),
    PLAN.replace('"action":"read"', '"action":"execute"'),
    PLAN + PLAN,
    '```json\n' + PLAN + '\n```',
    ' ' * 24_001,
    '[' * 1000 + '0' + ']' * 1000,
])
def test_structured_decoder_rejects_ambiguous_or_out_of_contract_output(content):
    with pytest.raises(InvalidStructuredOutput):
        decode_structured_response({'message': {'content': content}}, PlanProposal)


@pytest.mark.parametrize('response', [
    [],
    {'message': None},
    {'message': {'content': PLAN, 'tool_calls': [{'function': {'name': 'ignored'}}]}},
    {'message': {'content': PLAN}, 'done': False},
    {'message': {'content': PLAN}, 'done': True, 'done_reason': 'length'},
])
def test_structured_decoder_rejects_incomplete_and_non_json_modes(response):
    with pytest.raises(InvalidStructuredOutput):
        decode_structured_response(response, PlanProposal)


@pytest.mark.parametrize('error', [
    _ProviderHTTPError(503, 'temporarily unavailable'),
    _ProviderHTTPError(422, 'requested context too long'),
])
async def test_unrelated_provider_errors_never_trigger_plain_json_fallback(error):
    client = AsyncMock()
    client.chat.side_effect = error
    with pytest.raises(type(error), match='Ollama HTTP'):
        await request_structured_output(
            client, 'completion-only', [], PlanProposal, max_attempts=2, validate=lambda proposal: proposal,
        )
    assert client.chat.await_count == 1
    assert client.chat.await_args.kwargs['response_format']['type'] == 'object'


async def test_malformed_response_repair_preserves_token_usage_and_exact_approval(client, app, monkeypatch):
    (app.state.settings.data_dir / 'workspace' / 'note.txt').write_text('measured content')
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    ollama = app.state.workspace_objectives.ollama
    chat = AsyncMock(side_effect=[
        {'message': ['malformed envelope'], 'prompt_eval_count': 25, 'eval_count': 11},
        {'message': {'content': PLAN}, 'prompt_eval_count': 33, 'eval_count': 17},
    ])
    monkeypatch.setattr(ollama, 'chat', chat)

    proposal = await client.post(route+'/plan', json={'instruction': 'Read note.txt'})
    assert proposal.status_code == 200, proposal.text
    snapshot = proposal.json()
    assert snapshot['state']['status'] == 'ready' and snapshot['actions'] == []
    assert snapshot['metrics']['prompt_eval_count'] == 58
    assert snapshot['metrics']['eval_count'] == 28
    assert chat.await_count == 2
    assert all(call.kwargs['response_format']['type'] == 'object' for call in chat.await_args_list)

    approval = {'objective_id': snapshot['id'], 'revision': snapshot['revision']}
    assert (await client.post(route+'/run', json={**approval, 'revision': '0'*32})).status_code == 400
    assert (await client.get(route)).json()['actions'] == []
    assert (await client.post(route+'/run', json=approval)).status_code == 202
    await app.state.workspace_objectives.active[sid]
    finished = (await client.get(route)).json()
    assert finished['state']['status'] == 'completed'
    receipt, = finished['actions']
    assert receipt['observation']['text'] == 'measured content'


async def test_fallback_spends_only_the_remaining_attempt_and_cannot_create_a_plan(client, app, monkeypatch):
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    chat = AsyncMock(side_effect=[
        _ProviderHTTPError(400, 'model does not support format'),
        {'message': {'content': PLAN.replace('"path":"note.txt"', '"path":"../note.txt"')}},
    ])
    monkeypatch.setattr(app.state.workspace_objectives.ollama, 'chat', chat)
    response = await client.post(route+'/plan', json={'instruction': 'Read note.txt'})
    assert response.status_code == 400, response.text
    assert (await client.get(route)).json() is None
    assert chat.await_count == 2
    assert chat.await_args_list[1].kwargs['response_format'] is None
    assert app.state.db.one('SELECT COUNT(*) AS count FROM workspace_objective_actions')['count'] == 0


@pytest.mark.parametrize('metadata', [
    {'done_reason': 'max_tokens'}, {'done_reason': 'error'}, {'done_reason': []},
    {'done': 0}, {'done': 'true'}, {'error': 'generation failed'},
])
def test_complete_looking_plan_requires_normal_termination(metadata):
    with pytest.raises(InvalidStructuredOutput):
        decode_structured_response({'message': {'content': PLAN}, **metadata}, PlanProposal)


async def test_long_objective_kept_intact_or_refused(client, app, monkeypatch):
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    ollama = app.state.workspace_objectives.ollama
    monkeypatch.setattr(ollama, 'context_limit', lambda model: 4096)
    chat = AsyncMock(return_value={'message': {'content': PLAN}})
    monkeypatch.setattr(ollama, 'chat', chat)
    instruction = 'Read note.txt. ' + 'Please be careful. ' * 95 + 'Only note.txt.'
    result = await client.post(route+'/plan', json={'instruction': instruction})
    assert result.status_code == 200, result.text
    messages = chat.await_args.args[1]
    assert messages[1]['content'] == instruction
    assert 'Examples of the exact output' not in messages[0]['content']
    assert 'No shell' in messages[0]['content']
    rejected = await client.post(route+'/plan', json={'instruction': 'Read note.txt. ' + '語' * 2000})
    assert rejected.status_code == 400 and 'context' in rejected.text
    assert chat.await_count == 1
    assert (await client.get(route)).json()['revision'] == result.json()['revision']


async def test_repair_and_replan_require_new_revision(client, app, monkeypatch):
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    truncated = {'done_reason': 'max_tokens', 'message': {'content': PLAN}}
    valid = {'done': True, 'done_reason': 'stop', 'message': {'content': PLAN}}
    chat = AsyncMock(side_effect=[valid, truncated, truncated, truncated, valid])
    monkeypatch.setattr(app.state.workspace_objectives.ollama, 'chat', chat)
    first = (await client.post(route+'/plan', json={'instruction': 'Read note.txt'})).json()
    assert (await client.post(route+'/replan')).status_code == 400
    assert (await client.get(route)).json() == first
    revised = (await client.post(route+'/replan')).json()
    assert revised['id'] == first['id'] and revised['revision'] != first['revision']
    assert chat.await_count == 5
    approval = {'objective_id': first['id'], 'revision': first['revision']}
    assert (await client.post(route+'/run', json=approval)).status_code == 400
    assert (await client.get(route)).json()['actions'] == []


async def test_small_context_refuses_oversized_plain_fallback(client, app, monkeypatch):
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    ollama = app.state.workspace_objectives.ollama
    monkeypatch.setattr(ollama, 'context_limit', lambda model: 2048)
    chat = AsyncMock(side_effect=_ProviderHTTPError(400, 'model does not support format'))
    monkeypatch.setattr(ollama, 'chat', chat)
    result = await client.post(route+'/plan', json={'instruction': 'Read note.txt'})
    assert result.status_code == 400 and 'context' in result.text
    assert chat.await_count == 1
    assert (await client.get(route)).json() is None


async def test_retry_omits_examples_without_losing_outcomes_or_replaying_output(client, app, monkeypatch):
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    ollama = app.state.workspace_objectives.ollama
    valid = {'message': {'content': PLAN}}
    chat = AsyncMock(side_effect=[valid, {'message': {'role': 'tool', 'content': 'untrusted-marker'}}, valid])
    monkeypatch.setattr(ollama, 'chat', chat)
    assert (await client.post(route+'/plan', json={'instruction': 'Read note.txt'})).status_code == 200
    monkeypatch.setattr(ollama, 'context_limit', lambda model: 3072)
    result = await client.post(route+'/replan')
    assert result.status_code == 200, result.text
    initial, retry = [call.args[1] for call in chat.await_args_list[1:]]
    assert len(initial) == 3 and len(retry) == 4
    assert initial[1:] == retry[1:3]
    assert 'Prior bounded task outcomes' in retry[2]['content']
    assert 'untrusted-marker' not in str(retry)
    assert 'Examples of the exact output' not in retry[0]['content']
    assert result.json()['actions'] == []


@pytest.mark.parametrize('instruction,path', [
    ('Read whichever quarterly report seems most useful.', 'reports/q4.txt'),
    ('Read whichever quarterly report seems most useful.', 'report'),
    ('Read note.txt.bak.', 'note.txt'),
    ('Verify that status.txt contains "note.txt".', 'note.txt'),
])
async def test_unidentified_read_requires_clarification(client, app, monkeypatch, instruction, path):
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    chat = AsyncMock(return_value={'message': {'content': PLAN.replace('note.txt', path)}})
    monkeypatch.setattr(app.state.workspace_objectives.ollama, 'chat', chat)
    response = await client.post(route+'/plan', json={'instruction': instruction})
    assert response.status_code == 200, response.text
    snapshot = response.json()
    state = snapshot['state']
    assert state['awaiting_clarification'] and state['questions'] and state['tasks'] == []
    assert not snapshot['can_run'] and chat.await_count == 1
    approval = {'objective_id': snapshot['id'], 'revision': snapshot['revision']}
    assert (await client.post(route+'/run', json=approval)).status_code == 400
    assert (await client.get(route)).json()['actions'] == []


@pytest.mark.parametrize('path', ['note.txt', 'team/notes.txt', 'README', '"report"'])
async def test_explicit_workspace_path_still_needs_approval(client, app, monkeypatch, path):
    sid = await new(client)
    route = f'/api/sessions/{sid}/workspace-objective'
    filename = path.strip('"')
    chat = AsyncMock(return_value={'message': {'content': PLAN.replace('note.txt', filename)}})
    monkeypatch.setattr(app.state.workspace_objectives.ollama, 'chat', chat)
    result = await client.post(route+'/plan', json={'instruction': f'Read {path}.'})
    snapshot = result.json()
    assert snapshot['state']['tasks'][0]['path'] == filename
    assert snapshot['can_run'] and snapshot['actions'] == []
