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
