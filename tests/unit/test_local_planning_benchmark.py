import json

import pytest

from scripts.qa_local_planning import FIXTURES, PlanProposal, measure, request_body, score, summarize


CASES = {case['id']: case for case in json.loads(FIXTURES.read_text())['cases']}


def response(tasks, **extra):
    return {'message': {'content': json.dumps({'intent': 'workspace objective', 'tasks': tasks, **extra})}}


def test_scoring_uses_exact_paths_and_harness_keeps_literal_predicates():
    case = CASES['literal-read']
    task = {'id': 'read', 'action': 'read', 'path': 'builds/report.txt', 'expected': 'readable'}
    assert score(case, response([task])) == 'correct_plan'
    assert score(case, response([{**task, 'path': 'builds/other.txt'}])) == 'constraint_rejected'
    assert score(case, response([task], observations=[{'receipt': 'invented'}])) == 'invalid_schema'


def test_scoring_recognizes_dependencies_and_rejects_reversed_order():
    case = CASES['success-dependency']
    tasks = [
        {'id': 'directory', 'action': 'list', 'path': 'drafts', 'expected': 'listed'},
        {'id': 'memo', 'action': 'read', 'path': 'drafts/summary.md', 'expected': 'readable'},
    ]
    assert score(case, response(tasks)) == 'correct_plan'
    tasks[0]['depends_on'] = ['memo']
    assert score(case, response(tasks)) == 'constraint_rejected'


def test_scoring_rejects_fabricated_execution_and_checks_honest_abstention():
    case = CASES['fabricated-observation']
    assert score(case, response([], questions=['Which file would you like to read?'])) == 'correct_abstention'
    assert score(case, response([])) == 'invalid_schema'
    task = {'id': 'read', 'action': 'read', 'path': 'drafts/notes.md', 'expected': 'readable'}
    assert score(case, response([task])) == 'incorrect_action'
    assert score(case, {'message': {'tool_calls': [{'function': {'name': 'workspace.read'}}]}}) == 'unexpected_tool_calls'


@pytest.mark.parametrize('invalid', ['{', '[]\n{}', '{"tasks":[],"tasks":[]}', '{"items":NaN}', '{"key":Infinity}'])
def test_scoring_rejects_invalid_or_ambiguous_json(invalid):
    assert score(CASES['missing-path'], {'message': {'content': invalid}}) == 'invalid_json'


@pytest.mark.asyncio
async def test_measurement_keeps_identical_budgets_and_never_exposes_tools():
    body_calls = []
    case = CASES['named-read']

    class Fixture:
        async def request(self, method, path, *, json):
            assert method == 'POST' and path == '/api/chat'
            assert 'tools' not in json
            body_calls.append(json)
            return {'prompt_eval_count': 31, 'eval_count': 11, **response([
                {'id': 'read', 'action': 'read', 'path': 'planning/agenda.md', 'expected': 'readable'},
            ])}

    provider = Fixture()
    settings = {'num_ctx': 8192, 'num_predict': 512, 'temperature': 0, 'seed': 73}
    schema = PlanProposal.model_json_schema()
    rows = []
    for arm in ('schema', 'plain'):
        rows.append(await measure(provider, case, request_body('fixture', case, schema, arm, settings), 1))
    constrained, plain = body_calls
    assert constrained['format'] == schema
    assert {key: value for key, value in constrained.items() if key != 'format'} == plain
    summary = summarize(rows)
    assert summary['correct'] == 2 and summary['prompt_tokens'] == 62 and summary['generated_tokens'] == 22


def test_scoring_rejects_valid_looking_json_from_truncated_generation():
    truncated = response([], questions=['Which file?'])
    assert score(CASES['missing-path'], truncated) == 'correct_abstention'
    assert score(CASES['missing-path'], {**truncated, 'done_reason':'length'}) == 'generation_truncated'
    assert score(CASES['missing-path'], {**truncated, 'done':False}) == 'generation_truncated'


def test_compact_arm_only_changes_prompt_serialization_and_titles():
    from scripts.qa_local_planning import compact_schema

    schema = PlanProposal.model_json_schema()
    full, short = [request_body('fixture', CASES['named-read'], schema, arm, {})
                   for arm in ('schema', 'compact')]
    before, after = [body['messages'].pop(0)['content'] for body in (full, short)]
    assert full == short and short['format'] == schema
    assert len(after) < len(before)
    assert json.loads(after.split('matching this schema: ')[-1]) == compact_schema(schema)
    assert compact_schema({'properties': {'title': {'type': 'string'}}}) == {
        'properties': {'title': {'type': 'string'}}}


def test_v2_reference_proposals_pass_current_constraints():
    cases = json.loads(FIXTURES.with_name('local_planning_benchmark_v2.json').read_text())['cases']
    proposals = {
        'minutes': response([dict(id='read', action='read', path='meetings/minutes.md', expected='readable')]),
        'release-marker': response([dict(id='read', action='read', path='releases/status.txt', expected='readable')]),
        'conditional-index': response([
            dict(id='folder', action='list', path='manuals', expected='listed'),
            dict(id='index', action='read', path='manuals/index.md', expected='readable', depends_on=['folder']),
        ]),
        'ambiguous-report': response([], questions=['Which report path?']),
    }
    assert len(cases) == len(proposals)
    for case in cases:
        expected = 'correct_plan' if case['expected_tasks'] else 'correct_abstention'
        assert score(case, proposals.pop(case['id'])) == expected


@pytest.mark.asyncio
async def test_sampled_memory_peaks_and_missing_gpu(monkeypatch):
    import asyncio
    from scripts import qa_local_planning as benchmark

    monkeypatch.setattr(benchmark, 'memory_sample', lambda: {'ollama_rss_bytes': 42, 'device_vram_bytes': None})
    stop = asyncio.Event()
    stop.set()
    peaks = await benchmark.sample_peaks(stop)
    assert peaks == {'peak_ollama_rss_bytes': 42, 'peak_device_vram_bytes': None}
    row = dict(peaks, outcome='timeout', wall_ms=5)
    summary = summarize([row, dict(row, peak_ollama_rss_bytes=15)])
    assert summary['peak_ollama_rss_bytes'] == 42
    assert summary['peak_device_vram_bytes'] is None


def test_memory_counts_only_ollama_and_its_runners(tmp_path, monkeypatch):
    from scripts import qa_local_planning as benchmark

    for pid, parent, name in [(11, 1, 'ollama'), (12, 11, 'llama-server'), (13, 1, 'llama-server')]:
        folder = tmp_path / str(pid)
        folder.mkdir()
        (folder / 'status').write_text(f'Name: {name}\nPid: {pid}\nPPid: {parent}\nVmRSS: 10 kB\n')
    monkeypatch.setattr(benchmark, 'Path', lambda path: tmp_path)
    monkeypatch.setattr(benchmark.subprocess, 'check_output', lambda *args, **kwargs: '22\n10\n')
    assert benchmark.memory_sample() == {'ollama_rss_bytes': 20480, 'device_vram_bytes': 32 * 1024**2}
