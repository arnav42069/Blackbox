"""Time repeated and optionally changed synthetic planner requests without executing proposals."""
import argparse
import asyncio
import json
from pathlib import Path
import tempfile

from blackbox.core.ollama_client import OllamaClient
from blackbox.core.workspace_objective_graph import PlanProposal
from blackbox.settings import Settings
from blackbox.storage.db import Database
from scripts.qa_local_planning import FIXTURES, fingerprint, measure, request_body


def timings(row):
    """Keep absent or malformed provider nanoseconds distinct from measured zero."""
    result = {}
    for label, field in [('load', 'load_duration'), ('prompt', 'prompt_eval_duration'),
                         ('generation', 'eval_duration'), ('provider_total', 'total_duration')]:
        ns = row.get(field)
        result[label + '_ms'] = round(ns / 1_000_000, 3) if type(ns) is int and 0 <= ns < 2**63 else None
    return result


async def pair(provider, model, digest, context, *, compare_path=False):
    case = next(c for c in json.loads(FIXTURES.read_text())['cases'] if c['id'] == 'named-read')
    options = {'num_ctx': context, 'num_predict': 256, 'temperature': 0, 'seed': 73}
    requests = [('initial', case), ('repeat', case)]
    if compare_path:
        requests.append(('changed_path', {
            'instruction': 'Read planning/budget.md.',
            'expected_tasks': [{'action': 'read', 'path': 'planning/budget.md', 'expected': 'readable'}],
        }))
    schema = PlanProposal.model_json_schema()
    rows = []
    for variant, objective in requests:
        payload = request_body(model, objective, schema, 'schema', options)
        # Inspect residency independently. An earlier request may have timed out or been evicted.
        active = (await provider.request('GET', '/api/ps')).get('models')
        if isinstance(active, list) and all(isinstance(m, dict) and m.get('digest') for m in active):
            residency = 'warm' if any(m['digest'] == digest for m in active) else 'cold'
        else:
            residency = 'unknown'
        row = await measure(provider, objective, payload, 150)
        rows.append({'variant': variant, 'request_sha256': fingerprint(payload),
                     'residency': residency, 'outcome': row['outcome'], 'wall_ms': row['wall_ms'],
                     'prompt_tokens': row.get('prompt_eval_count'), 'generated_tokens': row.get('eval_count'),
                     **timings(row)})
        if row['outcome'] in ('timeout', 'provider_error', 'unsupported_format'):
            break
    return {'model': model, 'digest': digest, 'options': options, 'request_sha256': rows[0]['request_sha256'],
            'samples': rows}


async def profile(model, *, compare_path=False):
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        db = Database(root / 'probe.db')
        provider = OllamaClient(Settings(data_dir=root / 'data', config_dir=root / 'config',
                                         ollama_url='http://127.0.0.1:11434'), db)
        try:
            catalog = {item['name']: item for item in await provider.models()}
            if model not in catalog:
                raise ValueError('Choose an installed model by exact tag')
            version = (await provider.request('GET', '/api/version'))['version']
            context = min(4096, catalog[model].get('context_max_advertised') or 4096)
            result = await pair(provider, model, catalog[model]['digest'], context, compare_path=compare_path)
            return {'ollama_version': version, **result}
        finally:
            await provider.close()
            db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('model')
    parser.add_argument('--compare-path', action='store_true',
                        help='Add a third request with a different filename and the same inference settings.')
    args = parser.parse_args()
    print(json.dumps(asyncio.run(profile(args.model, compare_path=args.compare_path)), indent=2))
