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
