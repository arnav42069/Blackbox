from unittest.mock import AsyncMock

import pytest

from scripts.qa_planner_latency import pair, timings


def test_missing_or_invalid_timings_remain_unknown():
    assert timings({'load_duration': 0, 'eval_duration': False, 'total_duration': -1}) == {
        'load_ms': 0, 'generation_ms': None, 'provider_total_ms': None, 'prompt_ms': None}


@pytest.mark.asyncio
async def test_pair_checks_residency_and_repeats_the_same_request():
    provider = AsyncMock()
    reply = {'message': {'content': '{"intent":"read","tasks":[{"id":"a","action":"read",'
                                   '"path":"planning/agenda.md","expected":"readable"}]}'},
             'load_duration': 1200000, 'prompt_eval_duration': 21000000,
             'eval_duration': 42000000, 'total_duration': 70000000}
    provider.request.side_effect = [{'models': []}, reply, {'models': [{'digest': 'abc'}]}, reply]
    cold, warm = (await pair(provider, 'fixture', 'abc', 4096))['samples']
    assert [cold['residency'], warm['residency']] == ['cold', 'warm']
    assert cold['outcome'] == warm['outcome'] == 'correct_plan'
    assert [cold[key] for key in ('load_ms', 'prompt_ms', 'generation_ms', 'provider_total_ms')] == [1.2, 21, 42, 70]
    calls = provider.request.await_args_list
    assert calls[1] == calls[3] and 'tools' not in calls[1].kwargs['json']


@pytest.mark.asyncio
async def test_timeout_never_implies_a_warm_sample():
    provider = AsyncMock()
    provider.request.side_effect = [{'models': [{}]}, TimeoutError()]
    sample, = (await pair(provider, 'fixture', 'abc', 4096))['samples']
    assert sample['outcome'] == 'timeout' and sample['residency'] == 'unknown'
    assert sample['load_ms'] is None and sample['generation_ms'] is None
    assert provider.request.await_count == 2


@pytest.mark.asyncio
@pytest.mark.parametrize('path,correct', [('budget', True), ('agenda', False)])
async def test_changed_path_is_scored_separately_with_matching_budgets(path, correct):
    def reply(stem):
        return {'message': {'content': '{"intent":"read","tasks":[{"id":"a","action":"read",'
                                       '"path":"planning/' + stem + '.md","expected":"readable"}]}'}}

    provider = AsyncMock()
    warm = {'models': [{'digest': 'abc'}]}
    provider.request.side_effect = [
        {'models': []}, reply('agenda'), warm, reply('agenda'), warm, reply(path)]
    result = await pair(provider, 'fixture', 'abc', 4096, compare_path=True)
    first, repeat, changed = result['samples']
    assert [row['variant'] for row in result['samples']] == ['initial', 'repeat', 'changed_path']
    assert first['request_sha256'] == repeat['request_sha256'] == result['request_sha256']
    assert changed['request_sha256'] != first['request_sha256']
    assert repeat['residency'] == changed['residency'] == 'warm'
    assert changed['prompt_ms'] is None and changed['generated_tokens'] is None
    assert (changed['outcome'] == 'correct_plan') is correct
    calls = provider.request.await_args_list
    original, repeated, altered = (c.kwargs['json'] for c in calls[1::2])
    assert original == repeated and 'tools' not in original
    assert altered == {**original, 'messages': [
        original['messages'][0], {'role': 'user', 'content': 'Read planning/budget.md.'}]}


@pytest.mark.asyncio
async def test_timeout_on_repeat_stops_before_changed_path():
    provider = AsyncMock()
    provider.request.side_effect = [{'models': []}, {}, {'models': [{'digest': 'abc'}]}, TimeoutError()]
    initial, repeated = (await pair(provider, 'fixture', 'abc', 4096, compare_path=True))['samples']
    assert initial['outcome'] == 'malformed_response'
    assert repeated['outcome'] == 'timeout' and repeated['prompt_ms'] is None
    assert provider.request.await_count == 4
