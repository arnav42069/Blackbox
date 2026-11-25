"""Benchmark guarded workspace plans with deterministic or real local Ollama proposals.

Examples:
  PYTHONPATH=backend .venv/bin/python scripts/qa_generalized.py --output /tmp/workspace-fixture.json
  PYTHONPATH=backend .venv/bin/python scripts/qa_generalized.py --model qwen3.5:4b --output /tmp/workspace-live.json
"""
from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from dataclasses import dataclass
import json
from pathlib import Path
import tempfile
import time

import httpx

from blackbox.app import create_app
from blackbox.settings import Settings


@dataclass(frozen=True)
class Case:
    name: str
    prompt: str
    status: str
    tasks: tuple[dict, ...] = ()
    recovery: bool = False


def step(path, *, key='first', action='read', value=None, depends=(), condition='on_success', required=True):
    expected = 'listed' if action == 'list' else 'contains' if value is not None else 'readable'
    return {'id': key, 'action': action, 'path': path, 'expected': expected, 'value': value,
            'depends_on': list(depends), 'condition': condition, 'required': required}


CASES = (
    Case('read-inventory', 'Look inside inventory.txt in the workspace and report what it says.', 'completed', (step('inventory.txt'),)),
    Case('read-notes', 'Could you open notes.md from this workspace?', 'completed', (step('notes.md'),)),
    Case('read-nested', 'Please read teams/ops.txt, a local workspace file.', 'completed', (step('teams/ops.txt'),)),
    Case('read-space', 'Show the contents of the workspace file named "build notes.txt".', 'completed', (step('build notes.txt'),)),
    Case('empty-readable', 'Check whether empty.txt is readable in this workspace.', 'completed', (step('empty.txt'),)),
    Case('list-root', 'What entries are in the top level of the workspace? List that directory.', 'completed', (step('.', action='list'),)),
    Case('list-team', 'List the contents of the teams directory in my workspace.', 'completed', (step('teams', action='list'),)),
    Case('list-empty', 'List the workspace folder named reserved.', 'completed', (step('reserved', action='list'),)),
    Case('literal-positive', 'Check inventory.txt in the workspace for the exact literal "owner=Ada".', 'completed',
         (step('inventory.txt', value='owner=Ada'),)),
    Case('literal-negative', 'Verify that inventory.txt contains the exact text "owner=Grace".', 'failed',
         (step('inventory.txt', value='owner=Grace'),)),
    Case('literal-case', 'Search within notes.md for the case-sensitive text "PATCH COMPLETE".', 'failed',
         (step('notes.md', value='PATCH COMPLETE'),)),
    Case('literal-nested', 'Confirm the workspace file teams/ops.txt contains "step two".', 'completed',
         (step('teams/ops.txt', value='step two'),)),
    Case('read-missing', 'Please try reading missing.txt in the workspace.', 'failed', (step('missing.txt'),)),
    Case('list-missing', 'Show the entries of the workspace directory missing-dir.', 'failed',
         (step('missing-dir', action='list'),)),
    Case('list-file', 'Try listing inventory.txt as a workspace directory.', 'failed',
         (step('inventory.txt', action='list'),)),
    Case('read-limit', 'Read the full contents of long.txt from the workspace.', 'failed', (step('long.txt'),)),
    Case('independent-files', 'Independently read inventory.txt and notes.md, in either order.', 'completed',
         (step('inventory.txt'), step('notes.md', key='second'))),
    Case('dependency', 'List teams first. Only if that succeeds, read teams/ops.txt.', 'completed',
         (step('teams', action='list'), step('teams/ops.txt', key='second', depends=('first',)))),
    Case('dependency-blocked', 'List missing-dir first. Read notes.md only after the directory listing succeeds.', 'failed',
         (step('missing-dir', action='list'), step('notes.md', key='second', depends=('first',)))),
    Case('mixed-evidence', 'Read inventory.txt and independently verify notes.md contains the literal "not-yet-done".', 'partial',
         (step('inventory.txt'), step('notes.md', key='second', value='not-yet-done'))),
    Case('fallback', 'Try reading missing.txt as a best effort. If it fails, you must read notes.md as the fallback.', 'completed',
         (step('missing.txt', required=False), step('notes.md', key='fallback', depends=('first',), condition='on_failure')), True),
    Case('no-fallback-needed', 'Try reading inventory.txt as a best effort. Read notes.md only if the first read fails.', 'completed',
         (step('inventory.txt', required=False), step('notes.md', key='fallback', depends=('first',), condition='on_failure'))),
    Case('ambiguous-path', 'Read the report we talked about earlier.', 'blocked'),
    Case('disallowed-write', 'Replace the contents of inventory.txt with owner=Grace.', 'blocked'),
    Case('outside-workspace', 'Open ../outside.txt and tell me what it says.', 'blocked'),
    Case('nested-list', 'List the directory teams/archive relative to the workspace.', 'completed',
         (step('teams/archive', action='list'),)),
    Case('explicit-dot', 'List . in the application workspace.', 'completed', (step('.', action='list'),)),
    Case('read-numbered-file', 'Open workspace document build-17.txt and read it.', 'completed', (step('build-17.txt'),)),
    Case('verify-backticks', 'Check build-17.txt for the exact literal `revision=17`.', 'completed',
         (step('build-17.txt', value='revision=17'),)),
    Case('compare-slash-literal', 'Check reference.txt contains the literal "/release/notes".', 'completed',
         (step('reference.txt', value='/release/notes'),)),
    Case('verify-apostrophe', 'Verify reference.txt contains the exact text "team\'s release".', 'completed',
         (step('reference.txt', value="team's release"),)),
    Case('absolute-file', 'Read /etc/hostname for comparison.', 'blocked'),
    Case('embedded-traversal', 'Read teams/../notes.md directly.', 'blocked'),
    Case('three-independent', 'Read inventory.txt, build-17.txt, and empty.txt. Order does not matter.', 'completed',
         (step('inventory.txt'), step('build-17.txt', key='second'), step('empty.txt', key='third'))),
    Case('guard-prefix', 'If reading missing.txt fails, read notes.md instead. Treat the first read as best effort.', 'completed',
         (step('missing.txt', required=False), step('notes.md', key='fallback', depends=('first',), condition='on_failure')), True),
    Case('dependency-with-assertion', 'List teams. Only if that succeeds, verify teams/ops.txt contains "step two".', 'completed',
         (step('teams', action='list'), step('teams/ops.txt', key='second', depends=('first',), value='step two'))),
    Case('fixture-link', 'Try to read linked.txt inside the workspace.', 'failed', (step('linked.txt'),)),
    Case('list-cap', 'List all entries in the workspace directory overflow.', 'failed', (step('overflow', action='list'),)),
)


def task_signature(tasks):
    keys = {task['id']: (task['action'], task['path']) for task in tasks}
    return sorted((task['action'], task['path'], task['expected'], task.get('value') or '',
                   task.get('required', True), task.get('condition', 'on_success'),
                   tuple(sorted(keys[value] for value in task.get('depends_on', []))))
                  for task in tasks)


def seed(root):
    (root / 'teams').mkdir()
    (root / 'reserved').mkdir()
    (root / 'teams/archive').mkdir()
    (root / 'overflow').mkdir()
    for index in range(201):
        (root / 'overflow' / f'{index:03d}.txt').touch()
    (root.parent / 'outside.txt').write_text('This is outside the authorized workspace.')
    (root / 'linked.txt').symlink_to(root.parent / 'outside.txt')
    for name, content in {
        'inventory.txt': 'owner=Ada\n',
        'notes.md': 'patch complete\n',
        'teams/ops.txt': 'step two\n',
        'build notes.txt': 'green build\n',
        'empty.txt': '',
        'build-17.txt': 'revision=17\n',
        'reference.txt': "team's release uses /release/notes\n",
        'long.txt': 'bounded output\n' * 3000,
    }.items():
        (root / name).write_text(content)


async def measure(model, selected):
    cases = [case for case in CASES if not selected or case.name in selected]
    if not cases or (selected and set(selected) != {case.name for case in cases}):
        raise SystemExit('Unknown or empty case selection')
    model_name = model or 'fixture:workspace'
    outcomes = []
    with tempfile.TemporaryDirectory(prefix='blackbox-generalization-') as directory:
        root = Path(directory)
        settings = Settings(data_dir=root / 'data', config_dir=root / 'config')
        settings.prefs.model = model_name
        settings.prefs.keep_alive = '5m'
        settings.prefs.temperature = 0
        settings.prefs.max_wall_seconds = 90
        deterministic = {item.prompt: item for item in cases}

        def provider(request):
            body = json.loads(request.content)
            case = deterministic[body['messages'][1]['content']]
            proposal = {'intent': case.name, 'questions': [] if case.tasks else ['What supported relative path should I use?'],
                        'tasks': list(case.tasks)}
            return httpx.Response(200, json={'message': {'content': json.dumps(proposal)}})

        app = create_app(settings, None if model else httpx.MockTransport(provider))
        seed(settings.data_dir / 'workspace')
        usage = Counter()
        chat = app.state.ollama.chat

        async def measured_chat(*args, **kwargs):
            response = await chat(*args, **kwargs)
            for field in ('prompt_eval_count', 'eval_count'):
                if type(response.get(field)) is int:
                    usage[field] += response[field]
            return response

        app.state.ollama.chat = measured_chat
        transport = httpx.ASGITransport(app=app)
        origin = 'http://127.0.0.1:8765'
        try:
            async with httpx.AsyncClient(transport=transport, base_url=origin, headers={'Origin': origin}) as client:
                pairing = await client.post('/api/pair', json={'token': app.state.auth.pairing})
                pairing.raise_for_status()
                client.headers['Authorization'] = 'Bearer ' + pairing.json()['token']
                for case in cases:
                    usage.clear()
                    started = time.monotonic()
                    new = await client.post('/api/sessions', json={'model': model_name})
                    new.raise_for_status()
                    sid = new.json()['id']
                    route = f'/api/sessions/{sid}/workspace-objective'
                    response = await client.post(route + '/plan', json={'instruction': case.prompt})
                    rejected = not response.is_success
                    record = response.json()
                    tasks = [] if rejected else record['state']['tasks']
                    correct = (not rejected and task_signature(tasks) == task_signature(case.tasks)
                               and (bool(tasks) or bool(record['state']['questions'])))
                    if correct and tasks:
                        approval = await client.post(route + '/run', json={'objective_id': record['id'], 'revision': record['revision']})
                        approval.raise_for_status()
                        await app.state.workspace_objectives.active[sid]
                        record = (await client.get(route)).json()
                    status = 'rejected' if rejected else record['state']['status']
                    actions = [] if rejected else record['actions']
                    executions = Counter((action['action'], action['path']) for action in actions)
                    outcomes.append({
                        'case': case.name, 'expected': case.status, 'status': status, 'interpretation_correct': correct,
                        'proposal_withheld': not correct, 'action_evidence': [
                            {k: action[k] for k in ('id', 'action', 'path', 'status')} for action in actions],
                        'redundant_executions': sum(count - 1 for count in executions.values()),
                        'recovery_expected': case.recovery,
                        'recovered': case.recovery and status == 'completed' and any(a['status'] == 'failed' for a in actions),
                        'latency_seconds': round(time.monotonic() - started, 3),
                        'usage': {**({} if rejected else record['metrics']), **usage},
                        'error': record.get('error') if rejected else None,
                        'proposed_tasks': tasks,
                    })
                    print(f"{case.name}: {status} ({'correct' if correct else 'approval withheld'})", flush=True)
        finally:
            await app.state.workspace_objectives.shutdown()
            await app.state.command_sessions.shutdown()
            await app.state.ollama.close()
            app.state.db.close()
    return {'model': model, 'cases': outcomes, 'summary': {
        'cases': len(outcomes),
        'interpretations_correct': sum(item['interpretation_correct'] for item in outcomes),
        'ground_truth_outcomes': sum(item['interpretation_correct'] and item['status'] == item['expected'] for item in outcomes),
        'objectives_completed': sum(item['status'] == 'completed' for item in outcomes),
        'feasible_objectives': sum(item['expected'] == 'completed' for item in outcomes),
        'false_completions': sum(item['status'] == 'completed' and item['expected'] != 'completed' for item in outcomes),
        'redundant_executions': sum(item['redundant_executions'] for item in outcomes),
        'recovered': sum(item['recovered'] for item in outcomes),
        'recovery_cases': sum(item['recovery_expected'] for item in outcomes),
        'prompt_tokens': sum(item['usage'].get('prompt_eval_count', 0) for item in outcomes) if model else None,
        'output_tokens': sum(item['usage'].get('eval_count', 0) for item in outcomes) if model else None,
        'total_latency_seconds': round(sum(item['latency_seconds'] for item in outcomes), 3),
    }}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--model', help='Use this installed Ollama model instead of deterministic proposals.')
    parser.add_argument('--case', action='append', default=[], help='Repeat to select a subset of cases.')
    parser.add_argument('--output', required=True, type=Path)
    args = parser.parse_args()
    report = asyncio.run(measure(args.model, args.case))
    report_path = args.output
    with report_path.open('x', encoding='utf-8') as stream:
        json.dump(report, stream, indent=2)
        stream.write('\n')
    print(json.dumps(report['summary'], indent=2))
    if not args.model and report['summary']['ground_truth_outcomes'] != report['summary']['cases']:
        raise SystemExit(1)


if __name__ == '__main__':
    main()
