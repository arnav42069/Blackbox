"""Persisted, explicitly approved objectives limited to workspace file reads and listings."""
from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

from ..storage.db import now, uid
from ..storage.files import clean_text
from ..tools import workspace
from . import workspace_objective_graph as graph
from .ollama_client import OllamaError, rejects_response_format
from .workspace_plan_constraints import (
    PlanConstraintError, outside_workspace, preserve_constraints, preserve_replan_scope,
)


_INTERPRETATION = """Propose a plan for the user's local workspace objective, using the JSON schema.
Read-only actions: read relative workspace text files, or list relative workspace directories.
Permission is provided by the operator after reviewing the paths. No shell, writes, remote actions,
arbitrary tools, credentials or network. If the requested action is unsupported, unclear, or relies
on missing paths, return no tasks and a question or blocker. Use '.' only for listing the workspace.
Use readable for plain file inspection, listed for listing, and contains with the exact literal
requested by the user for a content assertion. Each required file or assertion needs its own task.
Provide only real dependencies from the user request, with on_failure only for explicit recovery.
If given prior task outcomes, retain completed and unresolved required tasks. Use the unresolved
objective and observations to propose a bounded recovery, never assume a task already succeeded.
Avoid guesses, new objectives, inferred facts, or claiming that execution took place.
Preserve each path spelling, preceding condition, and requested literal. For ordinary reads,
use expected=readable and value=null. For listings use expected=listed and value=null.
Do not include the user's surrounding quote delimiters in path or value. When no file or
directory is identifiable, ask; do not substitute the workspace root. Do not turn a write,
out-of-workspace path, or unsupported request into a read. Return a question instead.

Examples of the exact output:
"Open morning.md" -> {"intent":"Read morning notes","questions":[],"tasks":[{"id":"read","action":"read","path":"morning.md","depends_on":[],"condition":"on_success","expected":"readable","value":null,"required":true}]}
"List logs, then if successful check logs/state.txt contains 'done'" -> {"intent":"Review local logs and status","questions":[],"tasks":[{"id":"logs","action":"list","path":"logs","depends_on":[],"condition":"on_success","expected":"listed","value":null,"required":true},{"id":"state","action":"read","path":"logs/state.txt","depends_on":["logs"],"condition":"on_success","expected":"contains","value":"done","required":true}]}
"If reading primary.txt fails, use backup.txt" -> {"intent":"Use a local fallback if needed","questions":[],"tasks":[{"id":"primary","action":"read","path":"primary.txt","depends_on":[],"condition":"on_success","expected":"readable","value":null,"required":false},{"id":"backup","action":"read","path":"backup.txt","depends_on":["primary"],"condition":"on_failure","expected":"readable","value":null,"required":true}]}
"Change note.txt" -> {"intent":"Request to change a file","questions":["This is a read-only workspace. Which supported observation would you like?"],"tasks":[]}"""


class WorkspaceObjectives:
    def __init__(self, settings, db, ollama):
        self.settings, self.db, self.ollama = settings, db, ollama
        self.active: dict[str, asyncio.Task] = {}
        self.planning: set[str] = set()
        self.pausing: set[str] = set()
        self.cancelling: set[str] = set()

    @staticmethod
    def _decode(row):
        return json.loads(row['state_json'])

    def load(self, sid):
        row = self.db.one(
            'SELECT * FROM workspace_objectives WHERE session_id=? ORDER BY created_at DESC, id DESC LIMIT 1',
            (sid,),
        )
        if row is None:
            return None
        state = self._decode(row)
        audit = self.db.rows(
            'SELECT id, task_id, action, path, status, started_at, ended_at, observation_json '
            'FROM workspace_objective_actions WHERE objective_id=? ORDER BY started_at, id', (row['id'],),
        )
        for item in audit:
            item['observation'] = json.loads(item.pop('observation_json') or 'null')
        return {
            'id': row['id'], 'revision': row['revision'], 'state': state, 'actions': audit,
            'can_run': not self.busy(sid) and state.get('remaining_budget', 0) > 0
                       and (state.get('status') in {'interrupted', 'paused'} or graph.next_task(state) is not None),
            'executing': sid in self.active and not self.active[sid].done(),
            'pause_requested': sid in self.pausing,
            'metrics': json.loads(row['metrics_json']), 'replans': row['replans'],
            'failure': row['failure'], 'previous_failures': json.loads(row['failures_json']),
            'authorization': 'Read-only application workspace, with explicit approval of the exact plan.',
        }

    def busy(self, sid):
        task = self.active.get(sid)
        return sid in self.planning or (task is not None and not task.done())

    def _notify(self, sid, oid, phase, task_id=None):
        self.db.event(sid, None, 'workspace_objective_updated', {
            'objective_id': oid, 'phase': phase, 'task_id': task_id,
        })

    def _save(self, oid, state):
        self.db.execute('UPDATE workspace_objectives SET state_json=?, updated_at=? WHERE id=?',
                        (json.dumps(state), now(), oid))

    def _fail(self, oid, reason):
        row = self.db.one('SELECT failures_json FROM workspace_objectives WHERE id=?', (oid,))
        failures = json.loads(row['failures_json'])
        failures.append(reason)
        self.db.execute('UPDATE workspace_objectives SET failure=?, failures_json=? WHERE id=?',
                        (reason, json.dumps(failures), oid))

    def recover(self):
        # The server lock guarantees that none of these actions has a live owner.
        for row in self.db.rows('SELECT id, session_id, state_json FROM workspace_objectives'):
            state = self._decode(row)
            if state.get('status') != 'running' and not any(t.get('status') == 'running' for t in state.get('tasks', [])):
                continue
            with self.db.transaction():
                self._interrupt(row['session_id'], row['id'], state, 'The server stopped during an approved run.')

    def _interrupt(self, sid, oid, state, reason, *, terminal='interrupted'):
        state = graph.interrupt(state)
        if state['status'] != 'completed':
            state['status'] = terminal
        self._save(oid, state)
        self.db.execute(
            "UPDATE workspace_objective_actions SET status='interrupted', ended_at=? WHERE objective_id=? AND status='running'",
            (now(), oid),
        )
        self.db.execute('UPDATE workspace_objectives SET revision=? WHERE id=?', (uid(), oid))
        self._fail(oid, reason)
        self._notify(sid, oid, terminal)

    async def propose(self, sid, model, original, *, replan=False):
        if self.busy(sid):
            raise ValueError('A workspace objective is already running or being planned.')
        old = self.load(sid) if replan else None
        if replan and (old is None or old['replans'] >= 2 or old['state']['status'] in {'completed', 'cancelled'}
                       or old['state'].get('remaining_budget', 0) <= 0):
            raise ValueError('There is no objective with remaining replanning and execution budget.')
        if old:
            original = old['state']['original']
        original = clean_text(original).strip()
        if not original:
            raise ValueError('Enter a workspace objective.')
        self.planning.add(sid)
        try:
            messages = [{'role': 'system', 'content': _INTERPRETATION}, {'role': 'user', 'content': original}]
            if old:
                # Outcomes are facts. File contents are deliberately excluded from replanning input.
                facts = {'intent': old['state']['intent'], 'remaining_budget': old['state']['remaining_budget'],
                         'tasks': [{key: task[key] for key in ('id', 'action', 'path', 'depends_on', 'condition', 'expected', 'value', 'required', 'status', 'reason') if key in task}
                                   for task in old['state']['tasks']],
                         'outcomes': [{k: a[k] for k in ('task_id', 'status')} for a in old['actions']]}
                messages.append({'role': 'user', 'content': (
                    'Prior bounded task outcomes: ' + json.dumps(facts)
                    + '\nUse only the requested paths. An observed failure does not authorize a guessed substitute or backup. '
                      'To request a bounded retry, return that failed step with its same exact ID and definition fields '
                      '(omit runtime status and reason from the proposal). Do not reschedule successful work or invent a result.'
                )})
            started = now()
            usage = {}
            if outside_workspace(original):
                proposal = graph.PlanProposal(intent='Read-only workspace request', tasks=[], questions=[
                    'Use a relative path inside the application workspace without parent traversal.',
                ])
            else:
                try:
                    async with asyncio.timeout(self.settings.prefs.max_wall_seconds):
                        attempts = min(2, self.settings.prefs.max_turns)
                        schema = graph.PlanProposal.model_json_schema()
                        for attempt in range(1, attempts + 1):
                            try:
                                response = await self.ollama.chat(model, messages, response_format=schema, temperature=0)
                            except OllamaError as exc:
                                if schema is None or not rejects_response_format(exc):
                                    raise
                                if attempt == attempts:
                                    raise ValueError('This model rejected structured planning and no planning attempts remain.') from None
                                schema = None
                                messages.append({'role': 'user', 'content': 'Return only a JSON plan object. Its fields must match this schema: ' + json.dumps(graph.PlanProposal.model_json_schema())})
                                continue
                            for field in ('prompt_eval_count', 'eval_count'):
                                observed = response.get(field)
                                if type(observed) is int and observed >= 0:
                                    usage[field] = usage.get(field, 0) + observed
                            raw = response.get('message', {}).get('content')
                            try:
                                if not isinstance(raw, str) or len(raw) > 24000:
                                    raise ValueError('The model did not return a bounded plan proposal.')
                                proposal = graph.PlanProposal.model_validate_json(raw)
                                proposal = preserve_constraints(original, proposal)
                                if old:
                                    proposal = preserve_replan_scope(original, old['state']['tasks'], proposal)
                                break
                            except ValueError as exc:
                                if attempt == attempts:
                                    if isinstance(exc, PlanConstraintError):
                                        raise
                                    raise ValueError('The proposed plan failed validation. Clarify the objective or use a compatible model.') from None
                                feedback = (str(exc) if isinstance(exc, PlanConstraintError) else
                                            'The proposal failed schema validation. Use only the action, evidence and dependency fields in the examples.')
                                messages.append({'role': 'user', 'content': feedback})
                except TimeoutError as exc:
                    raise ValueError('The model did not produce a plan within the configured time budget.') from exc
            try:
                state = (graph.merge_replan(old['state'], proposal) if old else
                         graph.create_state(original, proposal, self.settings.prefs.max_tool_calls))
                if state is None and old:
                    state = old['state']
            except ValueError as exc:
                raise ValueError('The proposed plan failed validation. Clarify the objective or use a compatible model.') from exc
            oid, stamp = (old['id'] if old else uid()), now()
            metrics = dict(old['metrics']) if old else {}
            for field, observed in usage.items():
                metrics[field] = metrics.get(field, 0) + observed
            metrics['planning_seconds'] = round(metrics.get('planning_seconds', 0) + stamp - started, 3)
            with self.db.transaction():
                if old:
                    self._save(oid, state)
                    self.db.execute('UPDATE workspace_objectives SET revision=?,metrics_json=?,replans=replans+1,failure=NULL WHERE id=?',
                                    (uid(), json.dumps(metrics), oid))
                else:
                    self.db.execute(
                        'INSERT INTO workspace_objectives(id, session_id, revision, state_json, metrics_json, created_at, updated_at) VALUES (?,?,?,?,?,?,?)',
                        (oid, sid, uid(), json.dumps(state), json.dumps(metrics), stamp, stamp),
                    )
                self._notify(sid, oid, 'replanned' if old else 'proposed')
        finally:
            self.planning.discard(sid)
        return self.load(sid)

    def begin(self, sid, oid, revision):
        if self.busy(sid):
            raise ValueError('The workspace objective is already active.')
        current = self.load(sid)
        if not current or current['id'] != oid or current['revision'] != revision:
            raise ValueError('Review the current plan before approving it.')
        state = current['state']
        available = self.settings.prefs.max_tool_calls - len(current['actions'])
        state['remaining_budget'] = min(state['remaining_budget'], max(available, 0))
        resumed = state['status'] in {'interrupted', 'paused'}
        if state['status'] == 'paused':
            state['status'] = 'ready'
        elif resumed:
            saved_plan = {'intent': state['intent'], 'questions': [],
                          'tasks': [{key: task[key] for key in graph.WorkspaceTask.model_fields}
                                    for task in state['tasks']]}
            state = graph.merge_replan(state, saved_plan)
        task = graph.next_task(state)
        if task is None or state['remaining_budget'] <= 0:
            raise ValueError('There is no runnable task. Review the questions, dependencies and remaining budget.')
        # Approval is only valid for this graph snapshot. A replan requires a separate request and approval.
        with self.db.transaction():
            self._save(oid, state)
            self.db.execute('UPDATE workspace_objectives SET revision=?,failure=NULL WHERE id=?', (uid(), oid))
            self._notify(sid, oid, 'resumed' if resumed else 'approved')
        child = asyncio.create_task(self._run(sid, oid, state))
        self.active[sid] = child
        child.add_done_callback(lambda finished: self._finished(sid, oid, finished))

    def _finished(self, sid, oid, task):
        if self.active.get(sid) is not task:
            return
        self.active.pop(sid)
        self.pausing.discard(sid)
        was_cancelled = sid in self.cancelling
        self.cancelling.discard(sid)
        if task.cancelled():
            # A task cancelled before entering _run has no in-flight record to settle.
            current = self.load(sid)
            if was_cancelled and current and current['id'] == oid and current['state']['status'] not in {'completed', 'cancelled'}:
                with self.db.transaction():
                    self._interrupt(sid, oid, current['state'], 'Objective cancelled. Recorded evidence is retained.', terminal='cancelled')
        else:
            task.exception()  # The verifier already persisted the error state.

    async def _execute(self, task):
        ctx = SimpleNamespace(settings=self.settings)
        action = task['action']
        if action == 'read':
            return await workspace.read(ctx, workspace.Read(path=task['path']))
        if action == 'list':
            return await workspace.list_dir(ctx, workspace.LocalPath(path=task['path']))
        raise ValueError('Unsupported workspace operation.')

    async def _run(self, sid, oid, state):
        started = now()
        try:
            async with asyncio.timeout(self.settings.prefs.max_wall_seconds):
                while sid not in self.pausing and (task := graph.next_task(state)):
                    task_id, evidence_id = task['id'], uid()
                    with self.db.transaction():
                        state = graph.start_task(state, task_id) or state
                        self._save(oid, state)
                        self.db.execute(
                            'INSERT INTO workspace_objective_actions(id, objective_id, task_id, action, path, status, started_at) VALUES (?,?,?,?,?,?,?)',
                            (evidence_id, oid, task_id, task['action'], task['path'], 'running', now()),
                        )
                        self._notify(sid, oid, 'task_started', task_id)
                    await asyncio.sleep(0)  # Stream observers and cancellation can run between bounded actions.
                    try:
                        result = await self._execute(task)
                        text = result.stdout if task['action'] == 'read' else json.dumps(result.evidence)
                        observation = {'evidence_id': evidence_id, 'action': task['action'], 'path': task['path'],
                                       'ok': result.ok, 'truncated': result.truncated, 'text': text,
                                       'error': clean_text(result.summary) if not result.ok else None}
                    except (OSError, ValueError) as exc:
                        observation = {'evidence_id': evidence_id, 'action': task['action'], 'path': task['path'],
                                       'ok': False, 'truncated': False, 'text': '',
                                       'error': clean_text(str(exc))[:500]}
                    with self.db.transaction():
                        state = graph.record_observation(state, task_id, observation) or state
                        self.db.execute(
                            'UPDATE workspace_objective_actions SET status=?,ended_at=?,observation_json=? WHERE id=?',
                            ('observed' if observation['ok'] else 'failed', now(), json.dumps(observation), evidence_id),
                        )
                        self._save(oid, state)
                        self._notify(sid, oid, 'task_observed', task_id)
                    await asyncio.sleep(0)
                if sid in self.pausing and graph.next_task(state) is not None:
                    with self.db.transaction():
                        state['status'] = 'paused'
                        self._save(oid, state)
                        self.db.execute('UPDATE workspace_objectives SET revision=? WHERE id=?', (uid(), oid))
                        self._notify(sid, oid, 'paused')
        except asyncio.CancelledError:
            cancelled = sid in self.cancelling
            reason = ('Objective cancelled. Recorded evidence is retained.' if cancelled
                      else 'The operator or server interrupted execution.')
            with self.db.transaction():
                self._interrupt(sid, oid, state, reason, terminal='cancelled' if cancelled else 'interrupted')
            raise
        except TimeoutError:
            with self.db.transaction():
                self._interrupt(sid, oid, state, 'The configured wall-time budget expired.')
        except Exception:
            with self.db.transaction():
                self._interrupt(sid, oid, state, 'The verifier could not reconcile the recorded action.')
            raise
        finally:
            row = self.db.one('SELECT metrics_json FROM workspace_objectives WHERE id=?', (oid,))
            timings = json.loads(row['metrics_json'])
            timings['execution_seconds'] = round(timings.get('execution_seconds', 0) + now() - started, 3)
            with self.db.transaction():
                self.db.execute('UPDATE workspace_objectives SET metrics_json=? WHERE id=?', (json.dumps(timings), oid))
                self._notify(sid, oid, 'finished')

    def pause(self, sid, oid):
        current = self.load(sid)
        if not current or current['id'] != oid or sid not in self.active or self.active[sid].done():
            raise ValueError('There is no running workspace objective to pause.')
        self.pausing.add(sid)
        self._notify(sid, oid, 'pause_requested')

    def cancel(self, sid, oid):
        current = self.load(sid)
        if (sid in self.planning or not current or current['id'] != oid
                or current['state']['status'] in {'completed', 'cancelled'}):
            raise ValueError('There is no available workspace objective to cancel.')
        if sid in self.active and not self.active[sid].done():
            self.cancelling.add(sid)
            self.active[sid].cancel()
        else:
            with self.db.transaction():
                self._interrupt(sid, current['id'], current['state'],
                                'Objective cancelled. Recorded evidence is retained.', terminal='cancelled')

    def stop(self, sid):
        task = self.active.get(sid)
        if task is not None and not task.done():
            task.cancel()

    async def shutdown(self):
        tasks = list(self.active.values())
        for task in tasks:
            if not task.done():
                task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
