import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';

interface Observation {
  evidence_id: string;
  url: string;
  method: string;
  http_status: number;
  observed_at: number;
}

interface Control {
  code: string;
  title: string;
  status: string;
  observed: Record<string, string[]>;
  next_step: string | null;
}

interface Report extends Observation {
  id: string;
  current: boolean;
  model: string;
  model_prioritization: string;
  priority: string[];
  controls: Control[];
  content_type?: string[];
  limitations: string;
}

interface History {
  scope_recorded: boolean;
  observations: Observation[];
  reports: Report[];
}

export function DefensiveHTTPReview({ sid, eventID, close }: { sid: string; eventID?: number; close: () => void }) {
  const [history, setHistory] = useState<History | null>(null);
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const url = `/sessions/${sid}/defensive-http-review`;

  useEffect(() => {
    let active = true;
    api(url).then(result => { if (active) setHistory(result); })
      .catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [url, eventID]);

  const evidenceID = history?.observations.some(item => item.evidence_id === selected)
    ? selected : history?.observations[0]?.evidence_id;

  async function generate() {
    if (!evidenceID) return;
    setBusy(true);
    setError('');
    try {
      await api(url, { method: 'POST', body: JSON.stringify({ evidence_id: evidenceID }) });
      setHistory(await api(url));
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  }

  return <section class="workspace-objective" aria-label="HTTP evidence review">
    <header class="row"><h2>HTTP evidence review</h2><button onClick={close}>Close review</button></header>
    {error && <p role="alert" class="error">{error}</p>}
    {history && <>
      {!history.scope_recorded && <p>In Scope, attest authorization for the exact host and port.</p>}
      {!history.observations.length && <p>In Manual mode, request the HTTP headers for a known URL and approve the HEAD request once.</p>}
      {history.observations.length > 0 && <>
        <label class="field">Approved HEAD observation
          <select value={evidenceID} onChange={event => setSelected(event.currentTarget.value)}>
            {history.observations.map(item => <option key={item.evidence_id} value={item.evidence_id}>
              {item.url} · HTTP {item.http_status} · {item.evidence_id.slice(0, 12)}
            </option>)}
          </select>
        </label>
        <button disabled={busy} onClick={() => void generate()}>Generate defensive report</button>
      </>}
      {busy && <p role="status">Reviewing recorded evidence…</p>}
      {history.reports.map(report => <details key={report.id} open={report.id === history.reports[0]?.id}>
        <summary>{report.current ? 'Current scope' : 'Historical report'} · {report.url} · HTTP {report.http_status}</summary>
        <p>Evidence {report.evidence_id} · {new Date(report.observed_at * 1000).toLocaleString()}</p>
        {report.content_type?.length ? <p>Content-Type {report.content_type.join(' · ')}</p> : null}
        <p>Model prioritization {report.model_prioritization} · {report.model}</p>
        <table>
          <caption>Response header controls</caption>
          <thead><tr><th>Control</th><th>Result</th><th>Observed value</th><th>Next step</th></tr></thead>
          <tbody>{[...report.controls].sort((first, second) => {
            const rank = (code: string) => {
              const index = report.priority.indexOf(code);
              return index < 0 ? report.priority.length : index;
            };
            return rank(first.code) - rank(second.code);
          }).map(control => <tr key={control.code}>
            <td>{control.title}</td><td>{control.status}</td>
            <td>{Object.entries(control.observed).map(([name, values]) =>
              <div key={name}><code>{name}</code> {values.join(' · ')}</div>)}</td>
            <td>{control.next_step}</td>
          </tr>)}</tbody>
        </table>
        <p>{report.limitations}</p>
      </details>)}
    </>}
  </section>;
}
