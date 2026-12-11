"""Explicitly resumable EZ reads backed by same-session workspace receipts."""
import json

from ..tools.base import ToolResult
from ..tools.workspace import normalize_path
from .completion import workspace_report


class EZWorkspaceReads:
    def __init__(self, agent, ctx):
        self.agent = agent
        self.ctx = ctx
        self.db = ctx.db
        self.session = ctx.sid
        self.run_id = ctx.rid

    def save(self, state, status, **progress):
        state['status'] = status
        with self.db.transaction():
            self.db.execute(
                'INSERT INTO ez_workspace_read_state VALUES (?,?) ON CONFLICT(session_id) '
                'DO UPDATE SET payload_json=excluded.payload_json', (self.session, json.dumps(state)),
            )
            self.agent.event(self.session, self.run_id, 'ez_workspace_progress', status=status,
                             total=len(state['paths']), **progress)

    def saved_state(self):
        row = self.db.one('SELECT payload_json FROM ez_workspace_read_state WHERE session_id=?', (self.session,))
        state = json.loads(row['payload_json']) if row else None
        if state is not None and state['status'] == 'active':
            return state
        return None

    def receipts(self, state):
        if not state['attempts']:
            return {}
        placeholders = ','.join('?' for _ in state['attempts'])
        rows = self.db.rows(
            f'''SELECT t.id, t.status, t.output_json FROM tool_events t JOIN runs r ON r.id=t.run_id
                WHERE r.session_id=? AND t.tool_name='workspace.read' AND t.run_id IN ({placeholders})
                ORDER BY t.started_at, t.id''', (self.session, *state['attempts']),
        )
        observations = {}
        for row in rows:
            if row['status'] != 'success':
                continue
            result = ToolResult.model_validate_json(row['output_json'])
            path = (result.validated_arguments or {}).get('path')
            if result.ok and not result.truncated and path in state['paths']:
                observations[path] = (row['id'], result.stdout)
        return observations

    def finish(self, text):
        self.agent.finish_answer(self.session, self.run_id, text)

    async def run(self, paths=None, expected=None):
        permitted = self.ctx.settings.prefs.max_tool_calls
        if paths is None:
            state = self.saved_state()
            if not state:
                self.finish('There is no interrupted EZ workspace objective in this session.')
                return 'unsupported'
        else:
            root = self.ctx.settings.data_dir / 'workspace'
            paths = list(dict.fromkeys(normalize_path(root, path) for path in paths))
            state = {'paths': paths, 'expected': expected, 'max_calls': permitted,
                     'attempts': [], 'spent': 0, 'receipts': {}}

        paths, expected = state['paths'], state['expected']
        observations = self.receipts(state)
        if set(state['receipts']) - observations.keys():
            self.finish('A saved measurement is no longer in the execution ledger. Start a fresh workspace objective.')
            return 'checkpointed'
        state['receipts'] = {path: receipt for path, (receipt, _) in observations.items()}
        retained = len(observations)
        pending = [path for path in paths if path not in observations]
        remaining = min(state['max_calls'], permitted) - state['spent']
        # Reserve against the original objective budget, including interrupted attempts.
        if len(pending) > remaining or len(state['attempts']) >= state['max_calls']:
            self.finish('The requested workspace reads exceed the remaining objective tool budget.')
            return 'checkpointed'

        self.agent.event(self.session, self.run_id, 'objective_criteria', tools=['workspace.read'],
                         workspace_paths=paths, minimum_executions=len(paths), expected_text=expected)
        state['attempts'].append(self.run_id)
        self.save(state, 'active', observed=retained, remaining_budget=remaining)
        for path in pending:
            state['spent'] += 1
            remaining -= 1
            self.save(state, 'active', observed=len(observations), remaining_budget=remaining)
            result, receipt = await self.agent.execute_tool(self.ctx, 'workspace.read', {'path': path})
            if not result.ok or result.truncated:
                status = 'denied' if result.denied_reason else 'partial' if observations or result.truncated else 'failed'
                self.save(state, status, observed=len(observations), remaining_budget=remaining)
                details = ('\n\n' + workspace_report(observations, observations)) if observations else ''
                self.finish(f'{result.summary} · Evidence `{receipt}`.' + details)
                return status
            observations[path] = (receipt, result.stdout)
            state['receipts'][path] = receipt
            self.save(state, 'active', observed=len(observations), remaining_budget=remaining)

        matched = expected is None or expected in observations[paths[0]][1]
        status = 'completed' if matched else 'failed'
        reason = 'All required workspace reads returned evidence.' if matched else 'The required literal was absent.'
        self.agent.event(self.session, self.run_id, 'completion_review', decision='complete' if matched else 'failed',
                         reason=reason, evidence_ids=[observations[path][0] for path in paths])
        self.save(state, status, observed=len(observations), remaining_budget=remaining)
        timing = ('\n\nPrior observations are retained from the interrupted objective.' if retained else '')
        self.finish(reason + timing + '\n\n' + workspace_report(paths, observations))
        return status
