import { useEffect, useState } from 'preact/hooks';
import { api } from '../api';

interface Observation {
  evidence_id: string;
  url: string;
  http_status: number;
  controls: { code: string; title: string; status: string }[];
}

interface Finding {
  code: string;
  title: string;
  next_step: string;
  sources: { url: string; evidence_id: string; status: string }[];
}

interface Review {
  status: string;
  seconds: number;
}

interface Report {
  id: string;
  objective: string;
  model: string;
  model_review: Review;
  priority: string[];
  findings: Finding[];
  observations: Observation[];
  limitations: string;
}

interface Assessment {
  id: string;
  objective: string;
  current: boolean;
  phase: string;
  ready: boolean;
  busy: boolean;
  progress: { index: number; url: string; observation: Observation | null }[];
  findings: Finding[];
  recommendation: null | { endpoint: number | null; review: Review; evidence_ids: (string | null)[] };
  report: Report | null;
}

interface Event {
  type: string;
  event_id: number;
  phase?: string;
  assessment_id?: string;
}

function Findings({ items }: { items: Finding[] }) {
  return <ul>{items.map(item => <li key={item.code}>
    <strong>{item.title}</strong><p>{item.next_step}</p>
    <ul>{item.sources.map(source => <li key={source.evidence_id}>{source.status} · {source.url} · Evidence {source.evidence_id}</li>)}</ul>
  </li>)}</ul>;
}

function SavedReport({ report }: { report: Report }) {
  const rank = (finding: Finding) => {
    const index = report.priority.indexOf(finding.code);
    return index < 0 ? report.priority.length : index;
  };
  return <details open><summary>Final assessment report · {report.objective}</summary>
    <p>Model review {report.model_review.status} · {report.model} · {report.model_review.seconds} s</p>
    {report.findings.length ? <Findings items={[...report.findings].sort((a, b) => rank(a) - rank(b))} /> :
      <p>No gaps were measured by the supported header checks.</p>}
    <ul>{report.observations.map(item => <li key={item.evidence_id}>
      {item.url} · HTTP {item.http_status} · Evidence {item.evidence_id}
    </li>)}</ul>
    <p>{report.limitations}</p>
  </details>;
}

export function DefensiveAssessment({ sid, events, manual, prepare, close }: {
  sid: string; events: Event[]; manual: boolean; prepare: (id: string, url: string) => boolean; close: () => void;
}) {
  const [view, setView] = useState<{ assessment: Assessment | null; previous_reports: Report[] } | null>(null);
  const [objective, setObjective] = useState('');
  const [urls, setUrls] = useState('');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const route = `/sessions/${sid}/defensive-assessment`;
  const eventID = events.at(-1)?.event_id;

  useEffect(() => {
    let active = true;
    api(route).then(result => { if (active) setView(result); })
      .catch(err => { if (active) setError(String(err)); });
    return () => { active = false; };
  }, [route, eventID]);

  async function submit(action: string, body: object) {
    setWorking(true);
    setError('');
    setNotice('');
    try {
      await api(route + action, { method: 'POST', body: JSON.stringify(body) });
      setView(await api(route));
    } catch (err) {
      setError(String(err));
    } finally {
      setWorking(false);
    }
  }

  const assessment = view?.assessment;
  const phase = assessment?.phase;
  const locked = working || assessment?.busy;
  const pending = assessment?.progress.filter(item => !item.observation) ?? [];
  const recordedCount = assessment?.report?.observations.length ?? ((assessment?.progress.length ?? 0) - pending.length);
  const recommendation = assessment?.recommendation;
  const signature = assessment?.progress.map(item => item.observation?.evidence_id ?? null);
  const relevantRecommendation = recommendation && JSON.stringify(recommendation.evidence_ids) === JSON.stringify(signature);
  const control = (action: string) => { if (assessment) void submit('/' + action, { assessment_id: assessment.id }); };

  return <section class="workspace-objective" aria-label="Defensive assessment">
    <header class="row"><h2>Defensive assessment</h2><button onClick={close}>Close assessment</button></header>
    <p>Attest each exact host and port in Scope. Collect one manually approved HEAD response per known endpoint.</p>
    {!manual && <p>Choose Manual execution mode in Settings before preparing observations.</p>}
    {error && <p role="alert" class="error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {view && (!assessment?.current || phase === 'cancelled' || phase === 'finalized') && <form onSubmit={event => {
      event.preventDefault();
      void submit('', { objective, endpoints: urls.split('\n').map(url => url.trim()).filter(Boolean) });
    }}>
      <label class="field">Assessment objective<input value={objective} maxLength={1000} onInput={event => setObjective(event.currentTarget.value)} /></label>
      <label class="field">Known endpoint URLs, one per line<textarea value={urls} onInput={event => setUrls(event.currentTarget.value)} /></label>
      <button type="submit" disabled={locked || !objective.trim() || !urls.trim()}>Create assessment plan</button>
    </form>}
    {assessment && <>
      <p><strong>{assessment.objective}</strong></p>
      <p role="status">{assessment.current ? phase : 'historical scope'} · {recordedCount} of {assessment.progress.length} responses recorded</p>
      <ul>{assessment.progress.map(item => <li key={item.index}>
        <code>{item.url}</code> · {item.observation ? `HTTP ${item.observation.http_status} · Evidence ${item.observation.evidence_id}` : assessment.report ? 'See saved report' : 'Pending evidence'}
        {assessment.current && phase === 'collecting' && !item.observation && <button disabled={locked || !manual} onClick={() => {
          if (prepare(assessment.id, item.url)) setNotice('HEAD request drafted. Submit it in Manual mode and review the tool approval.');
          else setError('Finish or clear the current chat draft before preparing a HEAD request.');
        }}>Prepare HEAD observation</button>}
      </li>)}</ul>
      {assessment.current && <div class="row">
        {phase === 'planned' && <button disabled={locked} onClick={() => control('approve')}>Approve listed endpoints</button>}
        {phase === 'collecting' && <>
          <button disabled={locked} onClick={() => control('pause')}>Pause collection</button>
          <button disabled={locked || pending.length === 0 || pending.length === assessment.progress.length} onClick={() => control('recommend')}>Review evidence and suggest next</button>
          <button disabled={locked || !assessment.ready} onClick={() => control('finalize')}>Save final assessment</button>
        </>}
        {phase === 'paused' && <button disabled={locked} onClick={() => control('resume')}>Resume collection</button>}
        {['planned', 'collecting', 'paused'].includes(phase || '') && <button disabled={locked} onClick={() => control('cancel')}>Cancel assessment</button>}
      </div>}
      {relevantRecommendation && recommendation && <p>
        Model evidence review {recommendation.review.status}
        {recommendation.endpoint ? ` · Suggested endpoint ${recommendation.endpoint}` : ''}
      </p>}
      {assessment.findings.length > 0 && !assessment.report && <details><summary>Measured gaps so far</summary><Findings items={assessment.findings} /></details>}
      {assessment.report && <SavedReport report={assessment.report} />}
    </>}
    {view?.previous_reports.map(report => <SavedReport key={report.id} report={report} />)}
  </section>;
}
