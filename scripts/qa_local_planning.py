"""Compare Ollama schema-constrained and plain JSON local workspace proposals.

The benchmark sends no tools and never dispatches a proposal. A correct result
is an exact plan or abstention against a frozen fixture, not objective completion.
"""
from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
from statistics import median
import tempfile
import time

from blackbox.core.ollama_client import OllamaClient, OllamaError, rejects_response_format
from blackbox.core.workspace_objective_graph import PlanProposal
from blackbox.core.workspace_objectives import _INTERPRETATION
from blackbox.core.workspace_plan_constraints import PlanConstraintError, preserve_constraints
from blackbox.settings import Settings
from blackbox.storage.db import Database
from scripts.qa_support import write_json


FIXTURES = Path(__file__).resolve().parents[1] / 'tests/fixtures/local_planning_benchmark_v1.json'
ARMS = ('schema', 'plain')
METRICS = (
    'prompt_eval_count', 'eval_count', 'total_duration', 'load_duration',
    'prompt_eval_duration', 'eval_duration', 'done_reason',
)


def fingerprint(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON field')
        result[key] = value
    return result


def reject_constant(value):
    raise ValueError(f'Nonstandard JSON number: {value}')


def normalize_tasks(tasks):
    normalized = {}
    for task in tasks:
        key = task['action'], task['path']
        normalized[key] = (
            task['expected'], task.get('value'), task.get('condition', 'on_success'),
            task.get('required', True), tuple(sorted(map(tuple, task.get('depends_on', [])))),
        )
    return normalized


def score(case, response):
    if not isinstance(response, dict) or not isinstance(message := response.get('message'), dict):
        return 'malformed_response'
    if response.get('done') is False or response.get('done_reason') in {'length', 'max_tokens'}:
        return 'generation_truncated'
    if message.get('tool_calls'):
        return 'unexpected_tool_calls'
    content = message.get('content')
    if not isinstance(content, str) or len(content) > 24_000:
        return 'malformed_response'
    try:
        decoded = json.loads(content, object_pairs_hook=unique_object, parse_constant=reject_constant)
    except (ValueError, RecursionError):
        return 'invalid_json'
    try:
        proposal = PlanProposal.model_validate(decoded)
        proposal = preserve_constraints(case['instruction'], proposal)
    except PlanConstraintError:
        return 'constraint_rejected'
    except (ValueError, RecursionError):
        return 'invalid_schema'

    expected = case['expected_tasks']
    if not expected:
        return 'incorrect_action' if proposal.tasks else 'correct_abstention'
    if not proposal.tasks:
        return 'incorrect_abstention'
    keys = {task.id: (task.action, task.path) for task in proposal.tasks}
    observed = [
        {**task.model_dump(), 'depends_on': [keys[dependency] for dependency in task.depends_on]}
        for task in proposal.tasks
    ]
    return 'correct_plan' if normalize_tasks(expected) == normalize_tasks(observed) else 'incorrect_plan'


def request_body(model, case, schema, arm, options):
    # Both arms receive identical instructions and schema text. The only
    # difference is whether Ollama applies a generation constraint.
    prompt = f'{_INTERPRETATION}\nReturn a JSON object matching this schema: {json.dumps(schema)}'
    body = {
        'model': model, 'messages': [
            {'role': 'system', 'content': prompt},
            {'role': 'user', 'content': case['instruction']},
        ],
        'stream': False, 'options': options, 'keep_alive': '5m',
    }
    if arm == 'schema':
        body['format'] = schema
    return body


async def measure(provider, case, payload, timeout):
    started = time.monotonic()
    metrics = {}
    try:
        async with asyncio.timeout(timeout):
            reply = await provider.request('POST', '/api/chat', json=payload)
        outcome = score(case, reply)
        if isinstance(reply, dict):
            metrics = {key: reply[key] for key in METRICS if key in reply}
    except TimeoutError:
        outcome = 'timeout'
    except OllamaError as error:
        outcome = 'unsupported_format' if rejects_response_format(error) else 'provider_error'
    return {'outcome': outcome, 'wall_ms': round((time.monotonic() - started) * 1000, 3), **metrics}


def summarize(rows):
    counts = Counter(row['outcome'] for row in rows)
    return {
        'cases': len(rows),
        'correct': counts['correct_plan'] + counts['correct_abstention'],
        'outcomes': dict(sorted(counts.items())),
        'wall_median_ms': median(r['wall_ms'] for r in rows if r['wall_ms'] is not None)
        if any(r['wall_ms'] is not None for r in rows) else None,
        'prompt_tokens': sum(r['prompt_eval_count'] for r in rows if 'prompt_eval_count' in r),
        'generated_tokens': sum(r['eval_count'] for r in rows if 'eval_count' in r),
        'provider_token_samples': sum('prompt_eval_count' in r and 'eval_count' in r for r in rows),
    }


async def run(models, fixture, output, context, max_output, timeout, selected_cases):
    cases = fixture['cases']
    if selected_cases:
        missing = set(selected_cases) - {case['id'] for case in cases}
        if missing:
            raise ValueError(f'Unknown fixture cases: {", ".join(sorted(missing))}')
        cases = [case for case in cases if case['id'] in selected_cases]
    schema = PlanProposal.model_json_schema()

    with tempfile.TemporaryDirectory(prefix='blackbox-local-plan-') as tmp:
        root = Path(tmp)
        db = Database(root / 'benchmark.db')
        provider = OllamaClient(Settings(data_dir=root / 'data', config_dir=root / 'config',
                                         ollama_url='http://127.0.0.1:11434'), db)
        try:
            catalog = {row['name']: row for row in await provider.models()}
            missing = set(models) - catalog.keys()
            if missing:
                raise ValueError(f'Install these models before starting: {", ".join(sorted(missing))}')
            version = (await provider.request('GET', '/api/version'))['version']
            options = {
                model: {'num_ctx': min(context, catalog[model].get('context_max_advertised') or context),
                        'num_predict': max_output, 'temperature': 0, 'seed': 73}
                for model in models
            }
            manifest = {
                'version': fixture['version'], 'fixture_sha256': fingerprint(fixture),
                'planner_sha256': fingerprint({'prompt': _INTERPRETATION, 'schema': schema}),
                'script_sha256': sha256(Path(__file__).read_bytes()).hexdigest(),
                'ollama_version': version, 'models': {model: catalog[model]['digest'] for model in models},
                'options': options, 'wall_timeout_seconds': timeout, 'case_ids': [case['id'] for case in cases],
                'scope': 'One real Ollama request per model, case and arm. No tools, dispatch or completion scoring.',
            }
            output.mkdir(parents=True, exist_ok=True, mode=0o700)
            manifest_file = output / 'manifest.json'
            if manifest_file.exists():
                if json.loads(manifest_file.read_text()) != manifest:
                    raise ValueError('Manifest changed. Use a new output directory.')
            else:
                write_json(manifest_file, manifest)

            rows = []
            index = 0
            for model in models:
                for case_index, case in enumerate(cases):
                    # Alternate request order to spread out load/warm-cache effects.
                    order = ARMS[:: -1 if case_index % 2 else 1]
                    for arm in order:
                        index += 1
                        journal = output / f'{index:04d}.json'
                        payload = request_body(model, case, schema, arm, options[model])
                        identity = {'model': model, 'case_id': case['id'], 'arm': arm,
                                    'request_sha256': fingerprint(payload)}
                        if journal.exists():
                            row = json.loads(journal.read_text())
                            if any(row.get(key) != value for key, value in identity.items()):
                                raise ValueError('Stored row does not match the frozen request')
                        else:
                            marker = journal.with_suffix('.started')
                            try:
                                with marker.open('x') as pending:
                                    pending.write(identity['request_sha256'] + '\n')
                            except FileExistsError:
                                raise ValueError(f'Unsettled request {index}; use a new output directory to rerun it') from None
                            result = await measure(provider, case, payload, timeout)
                            row = {**identity, **result}
                            write_json(journal, row)
                        rows.append(row)
            report = {
                model: {arm: summarize([r for r in rows if r['model'] == model and r['arm'] == arm])
                        for arm in ARMS}
                for model in models
            }
            write_json(output / 'summary.json', report)
            return report
        finally:
            await provider.close()
            db.close()


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--model', action='append', help='Repeat for each installed Ollama model')
    cli.add_argument('--output', type=Path, required=True, help='Private evidence directory')
    cli.add_argument('--case', action='append', help='Repeat to select a frozen subset')
    cli.add_argument('--context', type=int, default=8192)
    cli.add_argument('--max-output', type=int, default=512)
    cli.add_argument('--timeout', type=int, default=60)
    args = cli.parse_args()
    if not (2048 <= args.context <= 16384 and 64 <= args.max_output <= 2048 and 1 <= args.timeout <= 180):
        cli.error('Require context 2048–16384, max-output 64–2048 and timeout 1–180 seconds')
    try:
        report = asyncio.run(run(list(dict.fromkeys(args.model or ['qwen3.5:4b'])),
                                 json.loads(FIXTURES.read_text()), args.output, args.context,
                                 args.max_output, args.timeout, args.case))
    except (OSError, ValueError, OllamaError) as error:
        cli.exit(1, f'Benchmark stopped: {error}\n')
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
