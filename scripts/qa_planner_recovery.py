"""Probe real local planner recovery in a disposable session, without approving a plan."""
import argparse
import asyncio
import json
from pathlib import Path
import tempfile
import time

from blackbox.core.ollama_client import OllamaClient, OllamaError
from blackbox.core.workspace_objectives import WorkspaceObjectives
from blackbox.settings import Preferences, Settings
from blackbox.storage.db import Database


class TruncatedFirstReply(OllamaClient):
    """Simulate an interrupted first response, then use real Ollama for repair."""

    calls = 0

    async def chat(self, *args, **kwargs):
        self.calls += 1
        if self.calls == 1:
            return {'done': True, 'done_reason': 'max_tokens', 'message': {'content': '{"tasks":['}}
        return await super().chat(*args, **kwargs)


async def probe(model):
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        settings = Settings(data_dir=root / 'data', config_dir=root / 'config',
                            ollama_url='http://127.0.0.1:11434',
                            prefs=Preferences(num_ctx=4096, num_predict=256))
        db = Database(root / 'probe.db')
        provider = TruncatedFirstReply(settings, db)
        planner = WorkspaceObjectives(settings, db, provider)
        sid = db.create_session(model)['id']
        try:
            catalog = {item['name']: item for item in await provider.models()}
            result = {'model': model, 'digest': catalog[model]['digest'],
                      'context': provider.context_limit(model)}
            instruction = 'Read note.txt. ' + 'Please be careful. ' * 95 + 'Only note.txt.'
            started = time.monotonic()
            try:
                snapshot = await planner.propose(sid, model, instruction)
                tasks = snapshot['state']['tasks']
                result.update(status=snapshot['state']['status'], metrics=snapshot['metrics'],
                              exact=[(t['action'], t['path'], t['expected']) for t in tasks]
                              == [('read', 'note.txt', 'readable')])
            except (ValueError, OllamaError) as error:
                result.update(status='rejected', reason=str(error))
            result.update(seconds=round(time.monotonic() - started, 2), attempts=provider.calls)
            if db.one('SELECT COUNT(*) AS count FROM workspace_objective_actions')['count']:
                raise RuntimeError('Planning dispatched an action')
            return result
        finally:
            await provider.close()
            db.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('models', nargs='+', help='Exact installed model names')
    for name in parser.parse_args().models:
        print(json.dumps(asyncio.run(probe(name))), flush=True)
