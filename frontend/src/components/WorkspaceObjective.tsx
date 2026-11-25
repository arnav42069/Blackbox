import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';

interface Task {
  id: string;
  action: 'read' | 'list';
  path: string;
  depends_on?: string[];
  condition?: string;
  expected: string;
  value?: string | null;
  required?: boolean;
  status?: string;
  reason?: string | null;
}

interface Action {
  id: string;
  task_id: string;
  status: string;
  observation?: { ok: boolean; truncated: boolean; text: string; error?: string | null } | null;
}

interface Objective {
  id: string;
  revision: string;
  can_run: boolean;
  executing: boolean;
  pause_requested: boolean;
  state: { original: string; intent: string; tasks: Task[]; questions?: string[]; status: string; remaining_budget: number; reason?: string };
  actions: Action[];
  failure?: string | null;
  previous_failures: string[];
  authorization: string;
  replans: number;
}

interface ObjectiveEvent {
  event_id: number;
  objective_id?: string;
  phase?: string;
  task_id?: string;
}

export function WorkspaceObjective({ sid, events, close }: { sid: string; events: ObjectiveEvent[]; close: () => void }) {
  const eventID = events.at(-1)?.event_id;
  const [objective, setObjective] = useState<Objective | null>(null);
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = `/sessions/${sid}/workspace-objective`;

  useEffect(() => {
    let current = true;
    api(url).then(result => { if (current) setObjective(result); })
      .catch(err => { if (current) setError(String(err)); });
    return () => { current = false; };
  }, [url, eventID]);

  async function post(path: string, body?: object) {
    setBusy(true);
    setError('');
    try {
      const result = await api(url + path, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });
      setObjective((path === '/plan' || path === '/replan') ? result : await api(url));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  const state = objective?.state;
  const running = objective?.executing || state?.status === 'running';
  const finished = state?.status === 'completed' || state?.status === 'cancelled';
  const activeTask = state?.tasks.find(task => task.status === 'running');
  const decisions = events.filter(event => event.objective_id === objective?.id).slice(-10);

  return <section class="workspace-objective" aria-label="Workspace objective">
    <header class="row"><h2>Workspace objective</h2><button onClick={close}>Close objectives</button></header>
    <form onSubmit={event => { event.preventDefault(); void post('/plan', { instruction }); }}>
      <label class="field">Objective request<textarea value={instruction} maxLength={4000} onInput={e => setInstruction(e.currentTarget.value)} /></label>
      <button type="submit" disabled={busy || running || !instruction.trim()}>Propose plan</button>
    </form>
    {error && <p role="alert" class="error">{error}</p>}
    {objective && state && <>
      <p><strong>{state.intent}</strong></p>
      <p>{state.original}</p>
      <p role="status">{objective.pause_requested ? 'pausing' : state.status} · {state.remaining_budget} actions remaining · {objective.replans} replans</p>
      {activeTask && <p>Active task <code>{activeTask.id}</code></p>}
      <p>{objective.authorization}</p>
      {objective.failure && <p class="error">{objective.failure}</p>}
      {state.reason && <p>{state.reason}</p>}
      {state.questions?.length ? <ul>{state.questions.map(question => <li key={question}>{question}</li>)}</ul> : null}
      {state.tasks.length > 0 && <table>
        <caption>Task dependencies</caption>
        <thead><tr><th>Task</th><th>Action</th><th>Prerequisites</th><th>Evidence required</th><th>Status</th></tr></thead>
        <tbody>{state.tasks.map(task => <tr key={task.id}>
          <td>{task.id}</td><td>{task.action} <code>{task.path}</code></td>
          <td>{task.depends_on?.length ? `${task.depends_on.join(', ')} (${task.condition === 'on_failure' ? 'failure' : 'success'})` : 'None'}</td>
          <td>{task.expected}{task.value ? ` “${task.value}”` : ''}{task.required === false ? ' (optional)' : ''}</td>
          <td>{task.status || 'pending'}{task.reason && <><br /><small>{task.reason.replaceAll('_', ' ')}</small></>}</td>
        </tr>)}</tbody>
      </table>}
      <div class="row">
        {running ? <button disabled={busy || objective.pause_requested} onClick={() => void post('/pause', { objective_id: objective.id })}>Pause after current step</button> :
          <button disabled={busy || finished || !objective.can_run}
            onClick={() => void post('/run', { objective_id: objective.id, revision: objective.revision })}>
            {['paused', 'interrupted'].includes(state.status) ? 'Resume exact plan' : 'Approve exact plan and run'}
          </button>}
        {!finished && <button disabled={busy} onClick={() => void post('/cancel', { objective_id: objective.id })}>Cancel objective</button>}
        {!running && !finished && (objective.actions.length > 0 || state.questions?.length) &&
          <button disabled={busy || objective.replans >= 2 || !state.remaining_budget} onClick={() => void post('/replan')}>Propose replan</button>}
      </div>
      {decisions.length > 0 && <details><summary>Planner decisions and execution history</summary>
        <ol>{decisions.map(event => <li key={event.event_id}>{event.phase?.replaceAll('_', ' ')}{event.task_id ? ` · ${event.task_id}` : ''}</li>)}</ol>
      </details>}
      {objective.actions.map(action => <details key={action.id}>
        <summary>{action.task_id} · {action.status} · Evidence {action.id.slice(0, 12)}</summary>
        {action.observation?.error && <p>{action.observation.error}</p>}
        {action.observation?.truncated && <p>Observation reached its output limit.</p>}
        {action.observation?.text && <pre>{action.observation.text}</pre>}
      </details>)}
      {objective.previous_failures.length > 0 && <details><summary>Previous failures</summary>
        <ul>{objective.previous_failures.map((reason, i) => <li key={i}>{reason}</li>)}</ul>
      </details>}
    </>}
  </section>;
}
