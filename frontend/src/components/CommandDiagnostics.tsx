import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';

interface Command {
  command: string;
  text?: string;
}

interface Result {
  index: number;
  id: string;
  status: string;
  stdout: string;
  stderr: string;
  exit_code: number | null;
  source_evidence_id?: string;
  elapsed_ms: number;
  summary: string;
  truncated: boolean;
}

interface Run {
  id: string;
  revision: string;
  status: string;
  model: string;
  request: string;
  commands: Command[];
  results: Result[];
  review: null | { verified: boolean; reported: unknown };
  note?: string;
}

interface CommandEvent {
  diagnostic_id?: string;
  event_id: number;
  type: string;
  stream?: 'stdout' | 'stderr';
  chunk?: string;
  index?: number;
}

export function CommandDiagnostics({ sid, events, close }: { sid: string; events: CommandEvent[]; close: () => void }) {
  const [run, setRun] = useState<Run | null>(null);
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = `/sessions/${sid}/diagnostics`;
  const lastChange = events.findLast(event => event.type.startsWith('diagnostic_') && event.type !== 'diagnostic_output')?.event_id;
  useEffect(() => {
    let active = true;
    api(url).then(result => { if (active) setRun(result); })
      .catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [url, lastChange]);

  async function send(path: string, body?: object) {
    setBusy(true);
    setError('');
    try {
      const result = await api(url + path, { method: 'POST', ...(body ? { body: JSON.stringify(body) } : {}) });
      setRun(path === '/plan' ? result : await api(url));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  const running = run?.status === 'running';
  const journal = events.filter(event => event.diagnostic_id === run?.id);
  const activeIndex = journal.findLast(event => event.type === 'diagnostic_started')?.index;
  return <section class="workspace-objective command-diagnostics" aria-label="Command diagnostics">
    <header class="row"><h2>Command diagnostics</h2><button onClick={close}>Close diagnostics</button></header>
    <p>Request pwd, whoami, echo, or ls in a disposable local fixture. Use fail for a missing-file test, timeout for a timeout test, and echo_result to print the preceding command’s measured exit code and output.</p>
    <form onSubmit={event => { event.preventDefault(); void send('/plan', { instruction }); }}>
      <label class="field">Diagnostic request<textarea value={instruction} maxLength={4000}
        onInput={event => setInstruction(event.currentTarget.value)} /></label>
      <button type="submit" disabled={busy || running || !instruction.trim()}>Propose commands</button>
    </form>
    {error && <p role="alert" class="error">{error}</p>}
    {run && <>
      <p role="status">Run {run.status.replaceAll('_', ' ')} · {run.model}</p>
      <p>{run.request}</p>
      {run.note && <p>{run.note}</p>}
      {run.status === 'proposed' && <button disabled={busy}
        onClick={() => void send('/run', { run_id: run.id, revision: run.revision })}>Approve and run diagnostics</button>}
      {running && <button disabled={busy} onClick={() => void send('/stop')}>Stop diagnostics</button>}
      <ol>
        {run.commands.map((command, index) => {
          const result = run.results.find(item => item.index === index);
          const chunks = journal.filter(event => event.type === 'diagnostic_output' && event.index === index);
          const stdout = result?.stdout ?? chunks.filter(event => event.stream === 'stdout').map(event => event.chunk).join('');
          const stderr = result?.stderr ?? chunks.filter(event => event.stream === 'stderr').map(event => event.chunk).join('');
          const status = result?.status ?? (running && activeIndex === index ? 'running' :
            run.status === 'proposed' || running ? 'pending' : 'not run');
          return <li key={index} class="diagnostic-command">
            <strong><code>{command.command}{command.text !== undefined ? ` ${JSON.stringify(command.text)}` : ''}</code></strong>
            <span> · {status.replaceAll('_', ' ')}</span>
            {(result || stdout || stderr) && <div aria-live="polite">
              {result && <p>Exit code {result.exit_code ?? 'unavailable'} · {result.elapsed_ms} ms · Evidence {result.id.slice(0, 12)}</p>}
              {result?.source_evidence_id && <p>Input evidence {result.source_evidence_id.slice(0, 12)}</p>}
              {result?.truncated && <p>Output limit reached.</p>}
              <small>stdout</small><pre aria-label="stdout">{stdout || '∅'}</pre>
              <small>stderr</small><pre aria-label="stderr">{stderr || '∅'}</pre>
            </div>}
          </li>;
        })}
      </ol>
      {run.review && <details open>
        <summary>{run.review.verified ? 'Model interpretation matched process evidence' : 'Model interpretation did not match process evidence'}</summary>
        <pre>{JSON.stringify(run.review.reported, null, 2)}</pre>
      </details>}
    </>}
  </section>;
}
