import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { useClipboard } from './useClipboard';
import { api } from '../api';

function CopyEvidence({tool, revision}: {tool: object, revision: number}) {
  const { copy, notice } = useClipboard(revision, 'Evidence copied');
  return <>
    <button class="copy" type="button" onClick={() => copy(JSON.stringify(tool, null, 2))}>Copy evidence</button>
    <small role="status">{notice}</small>
  </>;
}

function EvidenceOutput({tool, revision}: {tool: any, revision: number}) {
  const id = useId();
  const output = useRef<HTMLPreElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [canExpand, setCanExpand] = useState(false);
  const text = [tool.stdout || tool.chunks, tool.stderr,
    tool.evidence?.length ? JSON.stringify(tool.evidence, null, 2) : '',
  ].filter(Boolean).join('\n');

  useLayoutEffect(() => {
    const el = output.current!;
    function measure() {
      if (!el.clientHeight) return;
      const style = getComputedStyle(el);
      const limit = parseFloat(style.getPropertyValue('--collapsed-height'));
      const available = style.maxHeight !== 'none' &&
        (el.scrollHeight > el.clientHeight || el.offsetHeight > limit);
      setCanExpand(available);
      if (!available) setExpanded(false);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, [text]);

  return <>
    <pre ref={output} id={id} class={expanded ? '' : 'collapsed'}>{text}</pre>
    <div class="row">
      {canExpand && <button class="copy" type="button" aria-expanded={expanded}
        aria-controls={id} onClick={() => setExpanded(value => !value)}>
        {expanded ? 'Collapse' : 'Expand'}
      </button>}
      <CopyEvidence tool={tool} revision={revision}/>
    </div>
  </>;
}

export function Activity({events, sid, onError, hostAssessment}: {events:any[],sid:string,onError:(v:string)=>void,hostAssessment?: any}) {
  const revisions = new Map<string, number>();
  const tools = new Map<string,any>();
  const activeRun = events.findLast(event => event.type === 'run_started')?.run_id;
  const ezWorkspace = events.findLast(event => event.type === 'ez_workspace_progress');
  const ezTarget = events.findLast(event => event.type === 'ez_target_blocked' && event.run_id === activeRun);
  const criteria = events.findLast(event => event.type === 'objective_criteria' && event.run_id === activeRun);
  const latestAssessment = events.findLast(event => event.type === 'host_assessment_state')?.assessment;
  const assessment = latestAssessment?.status === 'active' && hostAssessment?.status === 'interrupted' &&
    latestAssessment?.run_id === hostAssessment?.run_id ? hostAssessment : latestAssessment || hostAssessment;
  for (const event of events) {
    if (!event.tool_id) continue;
    const tool = tools.get(event.tool_id) || {id:event.tool_id,name:event.name,status:'proposed',chunks:'',commands:[],ts:event.ts};
    if (event.type==='approval_required') {tool.status='approval';tool.args=event.args;}
    if (event.type==='approval_decision' && ['automatic','manual'].includes(event.source))
      tool.approvalLabel=event.approved ? (event.source==='automatic' ? 'Automatically approved · YOLO Mode' : 'Approved manually') : 'Denied by operator';
    if (event.type==='tool_started') {tool.status='running';tool.args=event.args;}
    if (event.type==='tool_arguments_received')tool.args=event.args;
    if (event.type==='tool_command') {tool.command=event.argv;tool.commands.push(event.argv);}
    if (event.type==='tool_output') tool.chunks += event.chunk;
    if (event.type==='tool_finished') Object.assign(tool,event);
    if (event.type==='tool_denied') {tool.status='denied';tool.summary=event.reason;}
    revisions.set(event.tool_id, event.event_id);
    tools.set(event.tool_id,tool);
  }
  async function approve(id:string, value:boolean) {
    try {await api(`/sessions/${sid}/approvals/${id}`,{method:'POST',body:JSON.stringify({approve:value})});}
    catch(e) {onError(String(e));}
  }
  return <div class="activity-log" aria-live="polite">
    {!events.length && <small>Idle // no tools executed</small>}
    {assessment && <section class="log-entry" aria-label="Local assessment progress">
      <strong>Local assessment · {assessment.status}</strong>
      <ul>{assessment.tasks.map((task:any)=><li key={task.id}>
        {task.label} · {task.status.replaceAll('_',' ')}
        {task.observation && <> · Evidence {task.observation.receipt.slice(0,12)}</>}
      </li>)}</ul>
      {!['active','completed'].includes(assessment.status) && <p>Send “Resume local assessment” to continue unfinished checks.</p>}
    </section>}
    {ezWorkspace && <div class="log-entry" aria-label="EZ workspace progress">
      <strong>Workspace reads · {ezWorkspace.observed}/{ezWorkspace.total} verified</strong>
      <p>{ezWorkspace.remaining_budget} actions remaining</p>
      {ezWorkspace.status === 'active' && ezWorkspace.run_id === activeRun &&
        events.some(e => e.run_id === activeRun && ['run_finished','run_cancelled','run_failed'].includes(e.type)) &&
        <p>Send “Resume workspace reads” to continue an interrupted objective.</p>}
    </div>}
    {ezTarget && <div class="log-entry" role="status">Target {ezTarget.target}<p>{ezTarget.reason}</p></div>}
    {criteria && <div class="log-entry">objective criteria
      <p>{(criteria.workspace_paths?.length ? criteria.workspace_paths : criteria.tools)?.join(', ')}</p>
      {criteria.expected_text && <p>Required file text {criteria.expected_text}</p>}
      {criteria.minimum_executions > 0 && <p>Required measured actions {criteria.minimum_executions}</p>}
      {criteria.require_title && <p>A measured page title is required.</p>}
    </div>}
    {Array.from(tools.values()).map(tool=><article key={tool.id} class={`tool-card ${tool.status}`}>
      <time>{new Date(tool.ts*1000).toLocaleTimeString()}</time>
      <header>{tool.status.toUpperCase()} · {tool.name}</header>
      <small>Evidence {tool.id.slice(0,12)}{tool.target ? ` · Target ${tool.target}` : ''}</small>
      {tool.approvalLabel && <p>{tool.approvalLabel}</p>}
      <pre>{JSON.stringify(tool.args || {},null,2)}</pre>
      {tool.command && <details><summary>Executed argv</summary><pre>{JSON.stringify(tool.commands,null,2)}</pre></details>}
      {tool.status==='approval' && <div class="row"><button onClick={()=>approve(tool.id,true)}>Approve once</button><button onClick={()=>approve(tool.id,false)}>Deny</button></div>}
      <p>{tool.summary || (tool.status==='running' ? 'Executing real tool…' : '')}</p>
      {tool.error&&<details class="tool-recovery"><summary>{tool.error.kind} · {tool.error.code}</summary><p>{tool.error.message}</p>{tool.error.suggestions?.map((item:string)=><p key={item}>{item}</p>)}{tool.error.previous_evidence_id&&<small>Prior evidence {tool.error.previous_evidence_id}</small>}</details>}
      <small>Exit {tool.exit_code ?? '—'} · {tool.elapsed_ms ?? 0} ms{tool.truncated ? ' · TRUNCATED' : ''}</small>
      {(tool.stdout || tool.stderr || tool.chunks || tool.evidence?.length>0) &&
        <EvidenceOutput key={sid} tool={tool} revision={revisions.get(tool.id)!}/>}
    </article>)}
    {events.filter(e=>['run_started','assistant_status','assistant_progress','run_finished','run_failed','run_cancelled','scope_required','completion_review','metrics','execution_plan','image_observations','scan_reused','goal_plan','goal_observation','goal_checkpoint','goal_state','target_preflight','target_context_changed'].includes(e.type)).slice(-30).map(e=><div key={e.event_id} class={`log-entry ${e.type==='run_failed'?'error':''}`}><time>{new Date(e.ts*1000).toLocaleTimeString()}</time> {e.type.replaceAll('_',' ')}<div>{e.message || e.text || e.value || e.reason || e.phase || (e.type==='image_observations'?'Visual transcription; not independently verified':'') || (e.type==='metrics'?`${e.tool_calls} tools · ${e.http_requests} HTTP requests`:'')}</div>{e.goal && <details><summary>Inspect goal checkpoint</summary><pre>{JSON.stringify(e.goal,null,2)}</pre></details>}{e.action && <pre>{JSON.stringify(e.action,null,2)}</pre>}{e.observation && <pre>{JSON.stringify(e.observation,null,2)}</pre>}{e.plan && <details><summary>Inspect execution plan</summary><pre>{JSON.stringify(e.plan,null,2)}</pre></details>}{e.observations && <details><summary>Inspect image observations</summary><pre>{JSON.stringify({observations:e.observations,findings:e.findings},null,2)}</pre></details>}</div>)}
  </div>;
}
