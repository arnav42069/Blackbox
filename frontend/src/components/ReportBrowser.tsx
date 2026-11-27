import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';

interface Control {
  id: string;
  label: string;
  kind: string;
}

interface Proposal {
  id: string;
  tool: string;
  control: string | null;
  value: string | null;
  reason: string;
}

interface PageObservation {
  url: string;
  text: string;
  aria: string;
  controls: Control[];
  dom: {tag: string; text: string}[];
  tables: {caption: string; rows: string[][]}[];
}

interface Review {
  id: string;
  objective: string;
  expected_text: string;
  urls: string[];
  status: string;
  pending: Proposal | null;
  observation: PageObservation | null;
  history: { tool: string; url: string; evidence_id: string; summary: string }[];
  remaining: number;
  blocker: string | null;
}

export function ReportBrowser({ sid, manual, vision, hide }: {
  sid: string;
  manual: boolean;
  vision: boolean;
  hide: () => void;
}) {
  const base = `/sessions/${sid}/report-browser`;
  const [review, setReview] = useState<Review | null>(null);
  const [ready, setReady] = useState(false);
  const [objective, setObjective] = useState('');
  const [urls, setUrls] = useState('');
  const [expected, setExpected] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [image, setImage] = useState('');
  const [description, setDescription] = useState('');

  useEffect(() => {
    let active = true;
    api(base).then(result => {
      if (active) { setReview(result.review); setReady(true); }
    }).catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [base]);

  useEffect(() => () => { if (image) URL.revokeObjectURL(image); }, [image]);

  async function submit(action: string, body: object = {}) {
    setWorking(true);
    setError('');
    try {
      const data = await api(base + action, { method: 'POST', body: JSON.stringify(body) });
      if (action === '/screenshot') {
        if (data.mime !== 'image/png' || typeof data.image !== 'string') throw Error('No PNG screenshot was returned.');
        const bytes = Uint8Array.from(atob(data.image), character => character.charCodeAt(0));
        setImage(URL.createObjectURL(new Blob([bytes], {type: 'image/png'})));
        setDescription('');
      } else if (action === '/interpret') {
        setDescription(data.description);
      } else {
        setReview(data);
        if (action !== '/propose') { setImage(''); setDescription(''); }
      }
    } catch (err) {
      setError(String(err));
      // An approval may have been consumed even when its response was interrupted.
      try { setReview((await api(base)).review); } catch { /* Retain the last observed state. */ }
    } finally {
      setWorking(false);
    }
  }

  const pending = review?.pending;
  const observation = review?.observation;
  const selected = observation?.controls.find(item => item.id === pending?.control);
  const terminal = ['completed', 'closed', 'cancelled', 'failed', 'blocked'].includes(review?.status ?? '');
  const locked = working || !manual;

  return <section class="workspace-objective" aria-label="Report browser">
    <header class="row"><h2>Report browser</h2><button onClick={hide}>Hide report browser</button></header>
    {error && <p class="error" role="alert">{error}</p>}
    {!manual && <p>Choose Manual execution mode in Settings to approve browser actions.</p>}
    {ready && (!review || terminal) && <form onSubmit={event => {
      event.preventDefault();
      void submit('', {objective: objective.trim(), expected_text: expected.trim(), urls: urls.split('\n').map(url => url.trim()).filter(Boolean)});
    }}>
      <label class="field">Review objective<input required value={objective} onInput={event => setObjective(event.currentTarget.value)} /></label>
      <label class="field">Expected text in the rendered report<input required value={expected} onInput={event => setExpected(event.currentTarget.value)} /></label>
      <label class="field">Authorized report URLs, one per line<textarea required value={urls} onInput={event => setUrls(event.currentTarget.value)} /></label>
      <button disabled={locked || !urls.trim() || !expected.trim() || !objective.trim()}>Create browser review</button>
    </form>}
    {review && <>
      <h3>{review.objective}</h3>
      <p role="status">Review {review.status} · {review.remaining} actions remaining</p>
      <p>Expected text · {review.expected_text}</p>
      <details><summary>Authorized URLs</summary><ul>{review.urls.map(url => <li key={url}><code>{url}</code></li>)}</ul></details>
      {review.blocker && <p role="alert">{review.blocker}</p>}
      {pending && <section aria-label="Proposed browser action">
        <h4>Proposed browser action</h4>
        <p><code>{pending.tool}</code>{pending.control && <span> · {selected?.label || pending.control} ({pending.control})</span>}</p>
        {pending.value && <p>Value · <code>{pending.value}</code></p>}
        <p>{pending.reason}</p>
        <button disabled={locked || terminal} onClick={() => void submit('/approve', {proposal_id: pending.id})}>Approve this action</button>
      </section>}
      {!terminal && <div class="row">
        {!pending && <button disabled={locked || review.remaining <= 0} onClick={() => void submit('/propose')}>Propose next action</button>}
        <button disabled={working} onClick={() => void submit('/close')}>End browser review</button>
      </div>}
      {observation && <>
        <h4>Observed page</h4>
        <p><code>{observation.url}</code></p>
        <pre aria-label="Rendered page text">{observation.text}</pre>
        <details><summary>Accessibility tree</summary><pre>{observation.aria}</pre></details>
        <details><summary>Rendered DOM</summary><pre>{JSON.stringify(observation.dom, null, 2)}</pre></details>
        {observation.controls.length > 0 && <details><summary>Interactive controls</summary><ul>
          {observation.controls.map(item => <li key={item.id}><code>{item.id}</code> · {item.kind} · {item.label}</li>)}
        </ul></details>}
        {observation.tables.length > 0 && <details><summary>Observed tables</summary>
          {observation.tables.map((table, index) => <table key={index}>
            {table.caption && <caption>{table.caption}</caption>}
            <tbody>{table.rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}</tbody>
          </table>)}
        </details>}
        {!terminal && <button disabled={locked} onClick={() => void submit('/screenshot')}>Capture page screenshot</button>}
        {image && <figure class="message"><img src={image} alt="Rendered report screenshot" />
          {vision && <button disabled={locked} onClick={() => void submit('/interpret')}>Interpret screenshot with selected model</button>}
          {description && <figcaption>{description}</figcaption>}
        </figure>}
      </>}
      {review.history.length > 0 && <details open><summary>Browser evidence</summary><ol>
        {review.history.map((entry, index) => <li key={entry.evidence_id || index}>
          <code>{entry.tool}</code> · {entry.summary}<p>{entry.url} · Evidence {entry.evidence_id}</p>
        </li>)}
      </ol></details>}
    </>}
  </section>;
}
