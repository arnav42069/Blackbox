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

interface Service {
  origin: string;
  evidence_ids: string[];
  urls: string[];
}

function Inventory({ services }: { services: Service[] }) {
  return <section aria-label="Observed HTTP services"><h4>Observed HTTP services</h4>
    {services.length ? <ul>{services.map(service => <li key={service.origin}><code>{service.origin}</code>
      <ul>{service.evidence_ids.map(id => <li key={id}>Evidence {id}</li>)}</ul>
    </li>)}</ul> : <p>Awaiting an approved HTTP response.</p>}
  </section>;
}

interface ListenerReceipt {
  id: string;
  ok: boolean;
  ports: number[];
  summary: string;
}

function Listeners({ receipt }: { receipt: ListenerReceipt }) {
  return <p>Loopback TCP listeners · {receipt.ok ? receipt.ports.join(', ') || 'None observed' : receipt.summary}
    {' · Evidence '}{receipt.id}</p>;
}

interface Report {
  criteria?: string;
  listener_receipt?: ListenerReceipt;
  services?: Service[];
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
  listener_ports: number[];
  listener_receipt?: ListenerReceipt;
  services: Service[];
  progress: { status: string; attempt: { summary: string | null; run_status: string; exit_code?: number | null } | null; index: number; url: string; observation: Observation | null }[];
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
    {report.criteria && <p>{report.criteria}</p>}
    <p>Model review {report.model_review.status} · {report.model} · {report.model_review.seconds} s</p>
    {report.findings.length ? <Findings items={[...report.findings].sort((a, b) => rank(a) - rank(b))} /> :
      <p>No gaps were measured by the supported header checks.</p>}
    <ul>{report.observations.map(item => <li key={item.evidence_id}>
      {item.url} · HTTP {item.http_status} · Evidence {item.evidence_id}
    </li>)}</ul>
    {report.listener_receipt && <Listeners receipt={report.listener_receipt} />}
    {report.services && <Inventory services={report.services} />}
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
  const [requireVPN, setRequireVPN] = useState(false);
  const [routing, setRouting] = useState<{assessment: string; index: number; message: string}|null>(null);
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

  async function checkRoute(index: number) {
    if (!assessment) return;
    setWorking(true);
    setError('');
    setRouting(null);
    try {
      const result = await api(route + '/route', { method: 'POST', body: JSON.stringify({
        assessment_id: assessment.id, index, require_vpn: requireVPN,
      }) });
      const descriptions: Record<string, string> = {
        route_available: result.vpn_route ? 'Route uses a VPN-like interface' : 'Kernel route available',
        vpn_required: 'No VPN route selected for this destination',
        no_route: 'No usable kernel route',
        unavailable: 'Kernel route diagnostics unavailable',
      };
      const message = descriptions[result.status] || 'Kernel route result unavailable';
      setRouting({ assessment: assessment.id, index,
        message: `${message}${result.interface ? ` on ${result.interface}` : ''}. Endpoint reachability is unverified.` });
    } catch (err) {
      setError(String(err));
    } finally {
      setWorking(false);
    }
  }

  return <section class="workspace-objective" aria-label="Defensive assessment">
    <header class="row"><h2>Defensive assessment</h2><button onClick={close}>Close assessment</button></header>
    <p>Attest the host and ports in Scope. Start with local listener discovery or enter known HTTP endpoints.</p>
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
      <button type="button" disabled={locked || !objective.trim()} onClick={() => {
        setUrls('');
        void submit('', { objective, endpoints: [] });
      }}>Start with local listener discovery</button>
    </form>}
    {assessment && <>
      <p><strong>{assessment.objective}</strong></p>
      <p role="status">{assessment.current ? phase : 'historical scope'} · {recordedCount} of {assessment.progress.length} responses recorded</p>
      {!assessment.report && assessment.listener_receipt && <Listeners receipt={assessment.listener_receipt} />}
      {!assessment.report && <Inventory services={assessment.services} />}
      {assessment.current && !assessment.report && assessment.progress.length > 0 && <label>
        <input type="checkbox" checked={requireVPN} onChange={event => {
          setRequireVPN(event.currentTarget.checked);
          setRouting(null);
        }} /> Check for a VPN route
      </label>}
      <ul>{assessment.progress.map(item => <li key={item.index}>
        <code>{item.url}</code> · {item.observation ? `HTTP ${item.observation.http_status} · Evidence ${item.observation.evidence_id}` : assessment.report ? 'See saved report' : 'Pending evidence'}
        {assessment.current && !assessment.report && ['planned', 'collecting', 'paused'].includes(phase || '') &&
          <button disabled={locked} onClick={() => void checkRoute(item.index)}>Check route</button>}
        {assessment.current && routing?.assessment === assessment.id && routing.index === item.index &&
          <p role="status">{routing.message}</p>}
        {item.attempt?.exit_code === 7 && <p>Connection failed. Confirm the service, port and route before retrying.</p>}
        {item.attempt?.exit_code === 28 && <p>The request timed out. Check the route and service before retrying.</p>}
        {['failed', 'blocked'].includes(item.status) && <span> · {item.status} · {item.attempt?.summary || item.attempt?.run_status || phase}</span>}
        {assessment.current && phase === 'collecting' && !item.observation && <button disabled={locked || !manual} onClick={() => {
          if (prepare(assessment.id, item.url)) setNotice('HEAD request drafted. Submit it in Manual mode and review the tool approval.');
          else setError('Finish or clear the current chat draft before preparing a HEAD request.');
        }}>Prepare HEAD observation</button>}
      </li>)}</ul>
      {!assessment.current && ['planned','collecting','paused'].includes(assessment.phase) && <button disabled={locked}
        onClick={() => control('renew')}>Continue under re-attested scope</button>}
      {assessment.current && <div class="row">
        {phase === 'planned' && assessment.progress.length === 0 && <>
          <button disabled={locked} onClick={() => control('listeners')}>Read local listeners on 127.0.0.1 · {assessment.listener_ports.join(', ')}</button>
          {assessment.listener_receipt?.ok && <>
            <label class="field">Endpoint URLs on observed ports<textarea value={urls} onInput={event => setUrls(event.currentTarget.value)} /></label>
            <button disabled={locked || !urls.trim()} onClick={() => void submit('/approve-listeners', {
              assessment_id: assessment.id, endpoints: urls.split('\n').map(url => url.trim()).filter(Boolean)
            })}>Approve selected observations</button>
          </>}
        </>}
        {phase === 'planned' && assessment.progress.length > 0 && <button disabled={locked} onClick={() => control('approve')}>Approve listed endpoints</button>}
        {phase === 'collecting' && <>
          {assessment.listener_ports.length > 0 && <button disabled={locked} onClick={() => control('listeners')}>
            Read local listeners on 127.0.0.1 · {assessment.listener_ports.join(', ')}</button>}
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
