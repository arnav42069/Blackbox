import { isDismissKey } from '../keyboard';
import { useState, useLayoutEffect, useRef } from 'preact/hooks';
import { api, readWorkspace } from '../api';

function useModalFocus(close:()=>void) {
  useLayoutEffect(()=>{
    const prior=document.activeElement as HTMLElement;
    const modal=document.querySelector('.modal') as HTMLElement;
    const controls=()=>Array.from(modal.querySelectorAll<HTMLElement>('button:enabled,input:enabled,select:enabled,textarea:enabled,a[href]'));
    function key(e:KeyboardEvent){
      if(isDismissKey(e)){e.preventDefault();close();}
      if(e.key==='Tab'){
        const list=controls(), first=list[0], last=list.at(-1);
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      }
    }
    modal.addEventListener('keydown',key);
    controls()[0]?.focus();
    return ()=>{modal.removeEventListener('keydown',key);prior?.focus();};
  },[]);
}

export function ScopeDialog({sid, scope, close, saved, error}:any) {
  useModalFocus(close);
  const [localError,setLocalError]=useState('');
  const [targets,setTargets]=useState((scope?.allowed_targets || []).join(', '));
  const [ports,setPorts]=useState(scope?.allowed_ports || '1-1000,8080,8443');
  const [roots,setRoots]=useState((scope?.allowed_remote_read_roots || ['/home']).join(', '));
  const [active,setActive]=useState(scope?.allow_active_scanning || false);
  const [attested,setAttested]=useState(false);
  const [budget,setBudget]=useState(scope?.max_requests_per_run || 100);
  const [ttl,setTtl]=useState('session_end');
  const [busy,setBusy]=useState(false);
  const split=(v:string)=>v.split(',').map(x=>x.trim()).filter(Boolean);
  async function submit(e:Event) {
    e.preventDefault();setBusy(true);
    try { const result=await api(`/sessions/${sid}/scope`,{method:'PUT',body:JSON.stringify({name:'Authorized lab',authorization_attested:attested,allowed_targets:split(targets),allowed_ports:ports,allowed_remote_read_roots:split(roots),allow_active_scanning:active,expires_at:ttl==='session_end'?ttl:Date.now()/1000+Number(ttl)*60,max_requests_per_run:Number(budget)})});saved(result);close();}
    catch(e){setLocalError(String(e));error(String(e));}finally{setBusy(false);}
  }
  return <div class="modal-shade"><form class="modal" role="dialog" aria-modal="true" aria-label="Authorize session scope" onSubmit={submit}>
    <h2>Authorize session scope</h2><p>Only add systems you own or have explicit permission to test. Scope is revoked when BlackBox restarts.</p>
    <label class="field">Exact IPs, CIDRs or hostnames<input required value={targets} onInput={e=>setTargets(e.currentTarget.value)} placeholder="127.0.0.1/32"/></label>
    <label class="field">Allowed TCP ports<input required value={ports} onInput={e=>setPorts(e.currentTarget.value)}/></label>
    <label class="field">Read-only SSH lab roots<input required value={roots} onInput={e=>setRoots(e.currentTarget.value)}/></label>
    <label class="field">HTTP request budget (1–500)<input type="number" min="1" max="500" value={budget} onInput={e=>setBudget(Number(e.currentTarget.value))}/></label>
    <label class="field">Authorization expires<select value={ttl} onChange={e=>setTtl(e.currentTarget.value)}><option value="session_end">On backend restart / session deletion</option><option value="30">In 30 minutes</option><option value="120">In 2 hours</option></select></label>
    <p><label><input type="checkbox" checked={active} onChange={e=>setActive(e.currentTarget.checked)}/> Allow bounded active scans and public path discovery</label></p>
    <p><label><input type="checkbox" required checked={attested} onChange={e=>setAttested(e.currentTarget.checked)}/> I am authorized to inspect these exact targets and read these lab paths.</label></p>
    <small>Read-only tools run automatically in Auto safe mode. No credential attacks, remote writes or unrestricted shell.</small>
    <div role="alert" class="error">{localError}</div><div class="row"><button type="button" onClick={close}>Cancel</button><button class="primary" disabled={!attested || busy}>Save authorization</button></div>
  </form></div>;
}

function validModelCheck(result: unknown): boolean {
  if (!result || typeof result !== 'object' || Array.isArray(result)) return false;
  const data = result as Record<string, unknown>;
  const diagnostics = data.diagnostics;
  if (diagnostics !== undefined && (!diagnostics || typeof diagnostics !== 'object' || Array.isArray(diagnostics))) return false;
  return ['vision', 'tools', 'structured'].every(kind => {
    if (typeof data[kind] !== 'boolean') return false;
    const detail = (diagnostics as Record<string, unknown> | undefined)?.[kind];
    if (detail === undefined) return true;
    return !!detail && typeof detail === 'object' && 'message' in detail &&
      typeof detail.message === 'string' && detail.message.trim().length > 0;
  });
}

export function capabilityStatus(model: any, kind: 'vision' | 'tools' | 'structured') {
  const diagnostic = model?.probes?.diagnostics?.[kind];
  if (model?.[kind] === true) return 'verified';
  if (diagnostic?.code === 'unsupported' || (kind !== 'structured' && model?.[`${kind}_advertised`] === false)) return 'unsupported';
  if (diagnostic !== undefined && (typeof diagnostic?.message !== 'string' || !diagnostic.message.trim())) {
    return 'result unavailable';
  }
  return diagnostic ? `probe failed: ${diagnostic.message}` : 'unprobed';
}

function modelMetadata(model: any) {
  if (!model) return [];
  const fields: string[] = [];
  if (typeof model.completion_advertised === 'boolean') fields.push(`Completion advertised ${model.completion_advertised ? 'yes' : 'no'}`);
  if (typeof model.completion_only_advertised === 'boolean') fields.push(`Completion-only metadata ${model.completion_only_advertised ? 'yes' : 'no'}`);
  if (typeof model.thinking === 'boolean') fields.push(`Thinking advertised ${model.thinking ? 'yes' : 'no'}`);
  if (Number.isSafeInteger(model.context_max_advertised) && model.context_max_advertised > 0) fields.push(`Model-declared context limit ${model.context_max_advertised} tokens`);
  if (Number.isSafeInteger(model.context_requested) && model.context_requested > 0) fields.push(`Requested context ${model.context_requested} tokens`);
  if (Number.isSafeInteger(model.context_effective) && model.context_effective > 0) fields.push(`Effective request context ${model.context_effective} tokens`);
  return fields;
}

type ProfileSummary = {name: string; host: string; port: number};

function profileSummaries(value: unknown): ProfileSummary[] {
  const message = 'Invalid profile list. Check the local configuration and try again.';
  if (!Array.isArray(value)) throw new Error(message);
  const names = new Set<string>();
  return value.map(row => {
    const {name, host, port} = row ?? {};
    if (typeof name !== 'string' || !name.trim() || names.has(name) ||
        typeof host !== 'string' || !host.trim() ||
        !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(message);
    }
    names.add(name);
    return {name, host, port};
  });
}

export function SettingsDialog({release,prefs,models,selectedModel,close,save,saving,localError,refresh}:any) {
  useModalFocus(close);
  const [value,setValue]=useState({...prefs});
  const [probing,setProbing]=useState(false);
  const [probe,setProbe]=useState('');
  const [probeTarget,setProbeTarget]=useState<string>(selectedModel || prefs.model);
  const [refreshNote,setRefreshNote]=useState('');
  const [probeError,setProbeError]=useState('');
  const [probeResult,setProbeResult]=useState<any>(null);
  const [profiles,setProfiles]=useState<ProfileSummary[]|null>(null);
  const [loadingProfiles,setLoadingProfiles]=useState(false);
  const [profileError,setProfileError]=useState('');
  const defaultSelect = useRef<HTMLSelectElement>(null);
  const unlistedDefault = !models.some((model:any) => model.name === value.model);
  const visionModels = models.filter((model:any) => model.vision === true);
  const unverifiedFallback = value.vision_model &&
    !visionModels.some((model:any) => model.name === value.vision_model);
  const metadata = modelMetadata({...models.find((m:any)=>m.name===probeTarget), ...probeResult});
  // Dialog checks belong to this mount. Preference writes are owned by the workspace.
  const profileRequest = useRef<AbortController | null>(null);
  const probeRequest = useRef<AbortController | null>(null);
  const probeButton = useRef<HTMLButtonElement>(null);
  const stopButton = useRef<HTMLButtonElement>(null);
  const restoreProbeFocus = useRef(false);
  useLayoutEffect(() => () => {
    profileRequest.current?.abort();
    profileRequest.current = null;
    probeRequest.current?.abort();
    probeRequest.current = null;
  }, []);
  useLayoutEffect(() => {
    if (!probing && restoreProbeFocus.current) {
      restoreProbeFocus.current = false;
      probeButton.current?.focus();
    }
  }, [probing]);

  function stopWaiting() {
    const request = probeRequest.current;
    if (!request) return;
    probeRequest.current = null;
    request.abort();
    restoreProbeFocus.current = true;
    setProbing(false);
    if (probeResult) setRefreshNote('Model list refresh cancelled.');
    else setProbe('Stopped waiting. The model check may still be running on the server.');
  }

  async function checkProfiles() {
    if (profileRequest.current) return;
    const request = new AbortController();
    profileRequest.current = request;
    cancel.current?.focus();
    setLoadingProfiles(true);
    setProfiles(null);
    setProfileError('');
    try {
      const rows = await readWorkspace('/ssh-profiles', request);
      if (profileRequest.current === request) setProfiles(profileSummaries(rows));
    } catch (err) {
      if (profileRequest.current === request) setProfileError(String(err));
    } finally {
      if (profileRequest.current === request) {
        profileRequest.current = null;
        setLoadingProfiles(false);
      }
    }
  }
  const change=(key:string,v:any)=>setValue({...value,[key]:v});
  const editNumber=(key:string,input:HTMLInputElement)=>
    change(key, input.value === '' ? '' : input.valueAsNumber);
  const cancel = useRef<HTMLButtonElement>(null);
  function submit(e: Event) {
    e.preventDefault();
    if (saving || probing) return;
    cancel.current?.focus();
    void save(value);
  }
  function targetProbe(model:string) {
    setRefreshNote('');
    setProbeTarget(model);
    setProbeResult(null);
    setProbe('');
    setProbeError('');
  }
  async function runProbe(refreshOnly = false) {
    if (probeRequest.current || saving) return;
    const request = new AbortController();
    probeRequest.current = request;
    const target = probeTarget;
    setProbeError('');
    setRefreshNote(refreshOnly ? 'Refreshing model list…' : '');
    cancel.current?.focus();
    setProbing(true);
    try {
      if (!refreshOnly) {
        setProbeResult(null);
        setProbe(`Testing ${target} with an image, echo tool and JSON schema…`);
        const result = await api(`/models/${encodeURIComponent(target)}/probe`, {method:'POST', signal: request.signal});
        if (probeRequest.current !== request) return;
        if (!validModelCheck(result)) throw new Error('Invalid model check response. Please try again.');
        setProbeResult(result);
        const measured = {...result, probes: result};
        setProbe(`Vision ${capabilityStatus(measured, 'vision')} · Tools ${capabilityStatus(measured, 'tools')} · Structured output ${capabilityStatus(measured, 'structured')}`);
      }
      try {
        const warning = await refresh(request);
        if (probeRequest.current === request && warning) {
          setProbeError(`The probe finished. Model list refresh failed. ${warning}`);
        }
      } catch (err) {
        if (probeRequest.current !== request) return;
        setProbeError(`The probe finished. Model list refresh failed. ${String(err)}`);
      }
    } catch (err) {
      if (probeRequest.current !== request) return;
      setProbe('');
      setProbeError(String(err));
    } finally {
      if (probeRequest.current === request) {
        if (refreshOnly) setRefreshNote('');
        restoreProbeFocus.current = document.activeElement === stopButton.current ||
          (refreshOnly && document.activeElement === cancel.current);
        probeRequest.current = null;
        setProbing(false);
      }
    }
  }
  return <div class="modal-shade"><form class="modal" role="dialog" aria-modal="true" aria-label="Settings" aria-busy={saving} onSubmit={submit}><h2>Settings</h2>
    {release && <p aria-label="Running release">BlackBox {release.version} · {release.commit ?
      <code title={release.commit}>{release.commit.slice(0, 12)}</code> : 'Unstamped build'}</p>}
    <fieldset disabled={saving} style={{display: "contents"}}>
    <label class="field">Default model
      <select ref={defaultSelect} value={value.model} disabled={probing} aria-describedby={unlistedDefault ? 'default-model-note' : undefined}
        onChange={e=>{const model=e.currentTarget.value;change('model',model);targetProbe(model);}}>
        {unlistedDefault && <option value={value.model}>{value.model}</option>}
        {models.map((m:any)=><option value={m.name}>{m.name}</option>)}
      </select>
    </label>
    {unlistedDefault && <small class="field" id="default-model-note">{models.length
      ? 'The default model is absent from the current model list. Choose a listed model to change it.'
      : 'No models are listed. Default model availability is unknown.'}</small>}
    {prefs.model !== value.model && !models.some((model:any)=>model.name === prefs.model) &&
      <button type="button" disabled={probing} onClick={()=>{
        change('model',prefs.model);
        targetProbe(prefs.model);
        defaultSelect.current?.focus();
      }}>Restore saved default <code>{prefs.model}</code></button>}
    {selectedModel && selectedModel !== value.model &&
      <button type="button" disabled={probing} onClick={()=>targetProbe(probeTarget === value.model ? selectedModel : value.model)}>
        {probeTarget === value.model ? 'Use session model for probe' : 'Use default model for probe'}
      </button>}
    <small id="probe-target" class="field">Probe model <code>{probeTarget}</code>
      {value.num_ctx !== prefs.num_ctx && <span> · Probes use the saved context of {prefs.num_ctx} tokens.</span>}
    </small>
    {metadata.length>0 && <p aria-label="Model metadata">{metadata.join(' · ')}</p>}
    <button type="button" ref={probeButton} aria-describedby="probe-target" disabled={probing} onClick={()=>runProbe()}>Probe capabilities</button>
    <div>
      {probing && <button type="button" ref={stopButton} onClick={stopWaiting}>Stop waiting</button>}
      {probe&&<p role="status">{probe} {refreshNote}</p>}
      {!probing && probeResult && (probeError || refreshNote) &&
        <button type="button" disabled={saving} onClick={()=>runProbe(true)}>Retry model list refresh</button>}
      {probeError && <p role="alert" class="error">{probeError}</p>}
    </div>
    <label class="field">Vision fallback model
      <select value={value.vision_model || ''} onChange={e=>change('vision_model',e.currentTarget.value || null)}>
        <option value="">Require selected model vision support</option>
        {unverifiedFallback && <option disabled value={value.vision_model}>{value.vision_model} (not verified)</option>}
        {visionModels.map((model:any)=><option value={model.name}>{model.name}</option>)}
      </select>
    </label>
    <label class="field">Scan freshness (seconds)<input type="number" required min="0" max="86400" value={value.scan_freshness_seconds} onInput={e=>editNumber('scan_freshness_seconds',e.currentTarget)}/></label>
    <label class="field">HTTP requests per second<input type="number" required min="1" max="5" value={value.http_rate} onInput={e=>editNumber('http_rate',e.currentTarget)}/></label>
    <label class="field">Discovery timeout (seconds)<input type="number" required min="1" max="40" value={value.discovery_timeout_seconds} onInput={e=>editNumber('discovery_timeout_seconds',e.currentTarget)}/></label>
    <p><label><input type="checkbox" checked={value.ez === true}
      onChange={e=>change('ez',e.currentTarget.checked)}/> <strong>EZ</strong> — Simplified autonomous operation</label></p>
    <label class="field">Execution mode<select value={value.mode} onChange={e=>change('mode',e.currentTarget.value)}><option value="auto_safe">Auto (safe)</option><option value="manual">Manual — approve each tool</option></select></label>
    <label class="field">Context tokens<input type="number" required min="2048" max="16384" value={value.num_ctx} onInput={e=>editNumber('num_ctx',e.currentTarget)}/></label>
    <label class="field">Output token limit (blank uses Ollama default)<input type="number" min="1" max="16384"
      value={value.num_predict ?? ''} onInput={e=>change('num_predict', e.currentTarget.value ? Number(e.currentTarget.value) : null)} /></label>
    <label class="field">Tool budget (1–20)<input type="number" required min="1" max="20" value={value.max_tool_calls} onInput={e=>editNumber('max_tool_calls',e.currentTarget)}/></label>
    <label class="field">Retention days<input type="number" required min="1" max="365" value={value.retention_days} onInput={e=>editNumber('retention_days',e.currentTarget)}/></label>
    <p><label><input type="checkbox" checked={value.visual_effects} onChange={e=>change('visual_effects',e.currentTarget.checked)}/> Subtle header texture</label></p>
    <button type="button" disabled={loadingProfiles} onClick={checkProfiles}>Check SSH profiles</button>
    {loadingProfiles && <p role="status">Reading local SSH profiles…</p>}
    {profileError && <p role="alert" class="error">{profileError}</p>}
    {profiles && <div role="status">{profiles.length===0 ? 'No SSH profiles configured.' :
      profiles.map(p=><p key={p.name}><code>{p.name}: {p.host}:{p.port}</code></p>)}</div>}
    <small class="field">SSH profiles are configured locally. Keys and credentials never enter model messages. See README.md.</small>
    </fieldset>
    {saving && <p role="status">Saving settings…</p>}
    <div role="alert" class="error">{localError}</div><div class="row"><button type="button" ref={cancel} onClick={close}>{saving ? 'Close' : 'Cancel'}</button><button class="primary" disabled={probing || saving}>Save settings</button></div>
  </form></div>;
}
