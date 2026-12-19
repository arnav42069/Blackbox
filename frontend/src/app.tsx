import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api, SessionChangedError, readWorkspace, ApiConnectionError, createSession, deleteSession, events as streamEvents, pair, paired, readSessionExport, retryMessage, submitMessage, pairingExpiredEvent, pairingExpiredMessage } from './api';
import { conversationMessages, executionState, reconcileSession, mergeJournal } from './conversation';
import { DiagnosticConsent } from './components/DiagnosticConsent';
import { Activity } from './components/Activity';
import { WorkspaceObjective } from './components/WorkspaceObjective';
import { CommandDiagnostics } from './components/CommandDiagnostics';
import { DefensiveHTTPReview } from './components/DefensiveHTTPReview';
import { ReportBrowser } from './components/ReportBrowser';
import { DefensiveAssessment } from './components/DefensiveAssessment';
import { Messages } from './components/Messages';
import { ScopeDialog, SettingsDialog, capabilityStatus } from './components/Dialogs';
import { PanelDivider, PanelEdge, useWorkspacePanels } from './workspace-panels';
import { useDisclosure, useComposerHeight, useKeyboardViewport, useTranscriptPosition } from './terminal-controls';

type DraftImage={file:File,url:string};
type InputError={kind:'file'|'count'|'paste',message:string};

// Check the shape used by the editor before allowing a full preferences write.
// The server remains responsible for value limits and policy.
const emptyReconnectMessage = 'No sessions appeared in this check. Reconnect to check again before creating another session.';

// Keep these limits aligned with Preferences in backend/blackbox/settings.py.
const preferenceBounds: Record<string, [number, number]> = {
  num_ctx: [2048, 16384], num_predict: [1, 16384], max_tool_calls: [1, 20],
  max_turns: [1, 12], max_wall_seconds: [5, 300], retention_days: [1, 365],
  scan_freshness_seconds: [0, 86400], http_rate: [1, 5], http_concurrency: [1, 2],
  discovery_timeout_seconds: [1, 40],
};

// Python counts Unicode code points. Each can occupy up to two UTF-16 units.
function validModelName(name: unknown): name is string {
  return typeof name === 'string' && name.length > 0 && name.length <= 320 &&
    Array.from(name).length <= 160 && !/[\x00-\x1f]/.test(name);
}

// The editor sends the entire object back to a schema that forbids extras.
const preferenceKeys = new Set([
  ...Object.keys(preferenceBounds), 'temperature', 'model', 'mode', 'keep_alive',
  'vision_model', 'ez', 'think', 'visual_effects',
]);

function validPreferences(value: any): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (Object.keys(value).some(key => !preferenceKeys.has(key))) return false;
  return validModelName(value.model) &&
    (value.mode === 'manual' || value.mode === 'auto_safe') &&
    ['0', '5m', '10m', '20m', '30m'].includes(value.keep_alive) &&
    (value.vision_model === null || typeof value.vision_model === 'string') &&
    Number.isFinite(value.temperature) && value.temperature >= 0 && value.temperature <= 1 &&
    ['ez', 'think', 'visual_effects'].every(key => typeof value[key] === 'boolean') &&
    Object.entries(preferenceBounds).every(([key, [min, max]]) => {
      const n = value[key];
      if (key === 'num_predict' && n === null) return true;
      return Number.isInteger(n) && n >= min && n <= max;
    });
}

function attachmentError(file: File, count: number): InputError | null {
  if(!['image/png','image/jpeg','image/webp'].includes(file.type))
    return {kind:'file',message:'Only PNG, JPEG and WebP images are accepted'};
  if(file.size===0) return {kind:'file',message:'Cannot attach an empty image. Choose a file with image data.'};
  if(file.size>8*1024*1024) return {kind:'file',message:'Each image must be at most 8 MiB'};
  if(count>=4) return {kind:'count',message:'Maximum four images per message'};
  return null;
}

async function readSession(sid: string, options: {signal?: AbortSignal; controller?: AbortController} = {}) {
  const path = `/sessions/${sid}`;
  // Stream restoration owns its cancellation and reconnect policy.
  const snapshot = options.signal
    ? await api(path, {signal: options.signal})
    : await readWorkspace(path, options.controller);
  if (snapshot?.id !== sid || !Array.isArray(snapshot.events) || !Array.isArray(snapshot.messages)) {
    throw new Error('Could not verify the session. Refresh or select it again.');
  }
  return snapshot;
}

function RecoveryButton({ label, recover, buttonRef, disabled = false }: { buttonRef?: { current: HTMLButtonElement | null }; label: string; disabled?: boolean; recover: (event: MouseEvent) => Promise<void> }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  async function activate(event: MouseEvent) {
    if (disabled || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await recover(event);
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return <button type="button" ref={buttonRef} aria-disabled={disabled || busy} aria-busy={busy} onClick={activate}>{label}</button>;
}

function useSessionPending(id?: string) {
  const [pendingIds, setPendingIds] = useState(new Set<string>());
  const latest = useRef(pendingIds);
  function publish(next: Set<string>) {
    latest.current = next;
    setPendingIds(next);
  }
  function setPending(sid: string, pending: boolean) {
    // A second submission can arrive before the disabled state renders.
    if (latest.current.has(sid) === pending) return false;
    const next = new Set(latest.current);
    if (pending) next.add(sid);
    else next.delete(sid);
    publish(next);
    return true;
  }
  return [!!id && pendingIds.has(id), setPending, () => publish(new Set<string>())] as const;
}

export function App() {
  const launchPairing = useRef(new URLSearchParams(location.hash.slice(1)).get('pair'));
  const [authenticated,setAuthenticated]=useState(() => !launchPairing.current && paired());
  const panels=useWorkspacePanels(authenticated);
  const [error,setError]=useState('');
  const [selectionError,setSelectionError]=useState('');
  const [detailReadError,setDetailReadError]=useState('');
  const [listReadError,setListReadError]=useState('');
  const detailRevision=useRef(0);
  const [messageRefreshError,setMessageRefreshError]=useState('');
  const messageReadRevision=useRef(0);
  const [inputError,setInputError]=useState<InputError|null>(null);
  const [streamError,setStreamError]=useState('');
  const [streamGeneration,reconnect]=useState(0);
  const [sessionStartupError,setStartupError] = useState<{step: 'list' | 'detail'; message: string} | null>(null);
  const [configurationError,setConfigurationError]=useState('');
  const startupError = configurationError || sessionStartupError?.message;
  const [checkingCatalog, setCheckingCatalog] = useState(true);
  const [startingWorkspace, setStartingWorkspace] = useState(true);
  const [startupGeneration,retryStartup]=useState(0);
  const creationNotice = useRef<HTMLDivElement>(null);
  const reconnectButton = useRef<HTMLButtonElement>(null);
  const retryPending = useRef(false);
  const [reconnecting, setReconnecting] = useState(false);
  const focusAfterRetry = useRef(false);
  function reconnectWorkspace(event: MouseEvent) {
    if (retryPending.current || creatingRef.current || creationCheck.current) return;
    retryPending.current = true;
    focusAfterRetry.current = event.detail === 0;
    setReconnecting(true);
    retryStartup(n => n + 1);
  }
  const [models,setModels]=useState<any[]>([]);
  const [prefs,setPrefs]=useState<any>(null);
  const creatingRef = useRef<{sid:null} | null>(null);
  const startupSessionID = useRef<string | undefined>(undefined);
  const creationAttempted = useRef(false);
  const [createdListIssue, setCreatedListIssue] = useState<{id: string; message: string} | null>(null);
  const [creationError, setCreationError] = useState('');
  const [checkingSaved, setCheckingSaved] = useState(false);
  const creationCheck = useRef<symbol | null>(null);
  const [checkResult, setCheckResult] = useState('');
  function showCreationError(message: string) {
    creationCheck.current = null;
    setCheckingSaved(false);
    setCheckResult('');
    setCreationError(message);
  }
  async function checkSavedSessions() {
    if (retryPending.current || creatingRef.current || creationCheck.current) return;
    const request = Symbol();
    creationCheck.current = request;
    setCheckingSaved(true);
    setCheckResult('');
    try {
      const list = await loadSessions();
      if (!list || creationCheck.current !== request) return;
      const active = currentID.current;
      const omitted = active && !list.some(row => row.id === active);
      if (omitted && (list.length < sessionLimit || removedSessions.current.has(active) ||
          !sessions.some(row => row.id === active))) {
        throw new Error('The active session is missing from the list.');
      }
      const listed = new Set(list.map(row => row.id));
      const missingSaved = Array.from(unlistedSessions.current.keys()).some(id => !listed.has(id));
      if (missingSaved && list.length < sessionLimit) {
        throw new Error('A newly saved session is missing from the list. Check again.');
      }
      applySessionList(list);
      if (list.length) setStartupError(previous => previous?.step === 'list' ? null : previous);
      if (omitted || missingSaved) {
        setCheckResult('Showing recent sessions with previously saved entries. Some sessions may be outside this list. Review Sessions before creating another session.');
        return;
      }
      setCheckResult(list.length
        ? 'Session list refreshed. Review Sessions before creating another session.'
        : 'No saved sessions appeared in this check. Check again before creating another session.');
    } catch (error) {
      if (creationCheck.current === request) setCheckResult('Could not check saved sessions. ' + String(error));
    } finally {
      if (creationCheck.current === request) {
        creationCheck.current = null;
        setCheckingSaved(false);
      }
    }
  }
  const [creating, setCreating] = useState(false);
  const [sessions, updateSessions] = useState<any[]>([]);
  const focusedSession = useRef<HTMLElement | null>(null);
  function setSessions(next: Parameters<typeof updateSessions>[0]) {
    const focused = document.activeElement;
    focusedSession.current = focused instanceof HTMLElement && focused.matches('#workspace-sessions .session-row')
      ? focused : null;
    updateSessions(next);
  }
  useLayoutEffect(() => {
    // Moving a keyed row can blur it even when the same button survives.
    const row = focusedSession.current;
    focusedSession.current = null;
    if (!row) return;
    if (!row.isConnected) {
      // Never transfer Enter to a different session or a creation action.
      const panel = document.getElementById('workspace-sessions');
      if (document.activeElement === document.body && panel?.getClientRects().length) {
        panel.focus({preventScroll: true});
      }
      return;
    }
    if (!row.getClientRects().length) return;
    if (document.activeElement === document.body) row.focus({preventScroll: true});
    if (document.activeElement === row) {
      row.scrollIntoView({block: 'nearest', inline: 'nearest'});
    }
  }, [sessions]);
  const [current,setCurrent]=useState<any>(null);
  const [events,setEvents]=useState<any[]>([]);
  const [text,setText]=useState('');
  const [images,setImages]=useState<DraftImage[]>([]);
  // Multiple drop or paste events can arrive before the next render.
  const pendingImages = useRef(images);
  function replaceImages(next: DraftImage[]) {
    pendingImages.current = next;
    setImages(next);
  }
  const [catalogError, setCatalogError] = useState('');
  const catalogRequest = useRef<symbol | null>(null);
  const pairingRevision = useRef(0);
  const [pendingModels, setPendingModels] = useState<Record<string, string>>({});
  const retryConnection = useRef<HTMLButtonElement>(null);
  const modelSelect = useRef<HTMLSelectElement>(null);
  const [modelError, setModelError] = useState('');
  const pendingModel = current && pendingModels[current.id];
  const [sending, setSending, clearSending] = useSessionPending(current?.id);
  const [deleting, setDeleting, clearDeleting] = useSessionPending(current?.id);
  const [stopping, setStopping, clearStopping] = useSessionPending(current?.id);
  const [connection,setConnection]=useState({message:'Checking Ollama…', reachable:false});
  const [connected,setConnected]=useState(false);
  const [dependencyMessages,setDependencyMessages]=useState<string[]>([]);
  const [release,setRelease]=useState<{version:string;commit:string|null}|null>(null);
  const [protocolWarning,setProtocolWarning]=useState('');
  const [dialog,setDialog]=useState('');
  const sessionsToggle = useRef<HTMLButtonElement>(null);
  const settingsOpener = useRef<HTMLButtonElement>(null);
  const settingsRequest = useRef<symbol | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState('');

  const disableRequest = useRef<symbol | null>(null);
  const preferenceRead = useRef<symbol | null>(null);
  const needsPreferenceRead = useRef(false);
  const [disableError, setDisableError] = useState('');
  const [disableConfirmed, setDisableConfirmed] = useState(false);
  const [disabling, setDisabling] = useState(false);
  const [checkingPreferences, setCheckingPreferences] = useState(false);
  const [preferenceError, setPreferenceError] = useState('');

  async function reconcilePreferences(event?: MouseEvent) {
    if (!needsPreferenceRead.current || preferenceRead.current || disableRequest.current || settingsRequest.current) return;
    const request = Symbol();
    const retryButton = event?.detail === 0 ? event.currentTarget : null;
    preferenceRead.current = request;
    setCheckingPreferences(true);

    try {
      const latest = await readWorkspace('/config');
      if (preferenceRead.current !== request) return;
      if (!validPreferences(latest)) throw new Error('Invalid preferences.');
      setPrefs(latest);
      setDisableError(latest.ez
        ? 'EZ mode is still enabled. Use Disable EZ mode again to turn it off.'
        : '');
      needsPreferenceRead.current = false;
      if (retryButton && document.activeElement === retryButton) {
        requestAnimationFrame(() => {
          if (document.activeElement === document.body && paired()) settingsOpener.current?.focus();
        });
      }
      setPreferenceError('');
    } catch {
      if (preferenceRead.current === request) {
        setPreferenceError('Could not verify current settings. Check again before editing.');
      }
    } finally {
      if (preferenceRead.current === request) {
        setDisableConfirmed(false);
        preferenceRead.current = null;
        setCheckingPreferences(false);
      }
    }
  }

  async function disableEZ() {
    if (disableRequest.current || disableConfirmed) return;
    const request = Symbol();
    disableRequest.current = request;
    setDisabling(true);
    if (settingsRequest.current) needsPreferenceRead.current = true;
    preferenceRead.current = null;
    setCheckingPreferences(false);
    try {
      const result = await api('/config/ez', {method:'PATCH', body:JSON.stringify({enabled:false})});
      if (disableRequest.current !== request) return;
      if (!validPreferences(result) || result.ez !== false) {
        throw new Error('Could not confirm EZ was disabled. Check settings before continuing.');
      }
      if (needsPreferenceRead.current) setDisableConfirmed(true);
      else {
        setDisableError('');
        setPrefs(result);
      }
    } catch (error) {
      if (disableRequest.current === request) {
        needsPreferenceRead.current = true;
        setDisableError(String(error));
      }
    } finally {
      if (disableRequest.current === request) {
        disableRequest.current = null;
        setDisabling(false);
        void reconcilePreferences();
      }
    }
  }

  async function saveSettings(value: Record<string, unknown>) {
    if (settingsRequest.current) return;
    const request = Symbol();
    settingsRequest.current = request;
    setSavingSettings(true);
    setSettingsError('');
    try {
      const confirmed = await api('/config', { method: 'PATCH', body: JSON.stringify(value) });
      if (settingsRequest.current !== request) return;
      // PATCH echoes the complete flat preferences object. Key order is irrelevant.
      const fields = Object.keys(value);
      if (!confirmed || typeof confirmed !== 'object' || Array.isArray(confirmed) ||
          Object.keys(confirmed).length !== fields.length ||
          fields.some(key => !Object.prototype.hasOwnProperty.call(confirmed, key) || confirmed[key] !== value[key])) {
        throw new Error('Could not confirm saved settings. Delivery is uncertain. Reload to check before retrying.');
      }
      if (!needsPreferenceRead.current) {
        setPrefs(confirmed);
        if (!confirmed.ez) setDisableError('');
      }
      setDialog(current => current === 'settings' ? '' : current);
    } catch (error) {
      if (settingsRequest.current === request) setSettingsError(String(error));
    } finally {
      if (settingsRequest.current === request) {
        settingsRequest.current = null;
        setSavingSettings(false);
        void reconcilePreferences();
      }
    }
  }

  const [workspaceOpen,setWorkspaceOpen]=useState(false);
  const [diagnosticsOpen,setDiagnosticsOpen]=useState(false);
  const [httpReviewOpen,setHttpReviewOpen]=useState(false);
  const [assessmentOpen,setAssessmentOpen]=useState(false);
  const [reportBrowserOpen,setReportBrowserOpen]=useState(false);
  const [pairCode,setPairCode]=useState('');
  const transcript=useTranscriptPosition(current?.id, authenticated);
  const follow=useRef(true);
  const fileInput=useRef<HTMLInputElement>(null);
  const currentID=useRef('');
  const pendingExport = useRef<AbortController | null>(null);
  const cancelExport = useRef<HTMLButtonElement>(null);
  useEffect(() => () => {
    pendingExport.current?.abort();
    pendingExport.current = null;
  }, []);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  function clearExport() {
    pendingExport.current?.abort();
    pendingExport.current = null;
    setExporting(false);
    setExportError('');
  }
  // A create reserves the same navigation slot as an explicit selection.
  const navigationRevision = useRef(0);
  const selectionRequest=useRef<{sid:string|null}|null>(null);
  const listRevision=useRef(0);
  // Session IDs are unique. Ignore delayed rows for deletions confirmed in this workspace.
  const unlistedSessions = useRef(new Map<string, Awaited<ReturnType<typeof createSession>>>());
  const removedSessions = useRef(new Set<string>());
  const transition=useRef<any>(null);
  const reconciled=(snapshot:any)=>reconcileSession(snapshot,transition.current);
  const draft=useRef<Record<string,string>>({});
  const imageRef=useRef<DraftImage[]>([]);
  const busy=current?.status==='running' || sending;
  const draftLocked = sending || deleting;
  const capability=models.find(m=>m.name===current?.model);
  const submissionBlocked = !current || busy || deleting || !!pendingModel || !connected || !capability;
  const canAttach=!!current && !busy && !deleting;
  const metadata=useDisclosure();
  const tools=useDisclosure();
  const composer=useComposerHeight(text,authenticated);
  const workbench=useKeyboardViewport(authenticated);
  useEffect(()=>{
    metadata.setOpen(false);
    tools.setOpen(false);
  }, [current?.id, authenticated]);
  const lastRun=[...events].reverse().find(e=>e.type==='run_started')?.run_id;
  const usedCalls=events.filter(e=>e.type==='tool_finished'&&e.run_id===lastRun).length;
  const awaitingApproval=busy && events.findLast(e=>e.run_id===lastRun &&
    ['approval_required','tool_started','tool_finished','tool_denied'].includes(e.type))?.type==='approval_required';
  const displayMessages=conversationMessages(current?.messages || [],events);
  const state=executionState(current?.status,events);
  const goalPhase=events.findLast(e=>e.type==='goal_state'&&e.goal_id===current?.task_goal?.id);
  const showConnection = !checkingCatalog && !startupError && prefs && (!connected || !models.length);
  const savedAvailability = current?.model_availability;
  const availability = current && connected && models.length && !capability &&
    savedAvailability?.status !== 'missing' && savedAvailability?.status !== 'unknown'
    ? {status: 'missing', alternatives: models.map(model => model.name)}
    : savedAvailability;
  const availabilityMessage = typeof availability?.message === 'string' && availability.message.trim()
    ? availability.message
    : availability?.status === 'missing' ? 'Saved model is unavailable. Select an installed alternative.'
    : availability?.status === 'unknown' ? 'Could not verify the saved model.' : '';
  const canRefreshModel = connected && models.length > 0 &&
    (availability?.status === 'missing' || availability?.status === 'unknown');
  const alternatives = availability?.alternatives;
  const alternativeNames = Array.isArray(alternatives) &&
    alternatives.every(name => validModelName(name) && name.trim()) ? alternatives.join(', ') : '';
  const needsCatalogRefresh = Boolean(current?.model && (!connected || !capability || current.model_availability?.status === 'unknown'));
  const modelStatus = !connected || current?.model_availability?.status === 'unknown'
    ? 'Model availability unknown'
    : capability
      ? `Vision ${capabilityStatus(capability, 'vision')} · Tools ${capabilityStatus(capability, 'tools')} · Structured output ${capabilityStatus(capability, 'structured')}`
      : 'Model not installed — select an installed model';

  useEffect(() => {
    function onPairingExpired() {
      pairingRevision.current++;
      setStartingWorkspace(true);
      retryPending.current = false;
      focusAfterRetry.current = false;
      setReconnecting(false);
      setStartupError(null);
      setConfigurationError('');
      setPrefs(null);
      setDisableConfirmed(false);
      setDisableError('');
      disableRequest.current = preferenceRead.current = null;
      needsPreferenceRead.current = false;
      setDisabling(false);
      setCheckingPreferences(false);
      setPreferenceError('');
      settingsRequest.current = null;
      setSavingSettings(false);
      setSettingsError('');
      setDialog('');
      catalogRequest.current = null;
      clearSending();
      clearDeleting();
      clearStopping();
      setPendingModels({});
      setModelError('');
      // Reopening after pairing is not a refresh of the current draft.
      // Restore text only after a fresh session selection, never during bootstrap.
      setText('');
      setCurrent(null);
      setSessions([]);
      creationAttempted.current = false;
      setEvents([]);
      transition.current = null;
      setModels([]);
      setConnected(false);
      setCatalogError('');
      setConnection({message:'Checking Ollama…', reachable:false});
      setDependencyMessages([]);
      setProtocolWarning('');
      setRelease(null);
      clearImages();
      clearExport();
      currentID.current='';
      startupSessionID.current = undefined;
      creatingRef.current = null;
      setCreating(false);
      showCreationError('');
      setCreatedListIssue(null);
      removedSessions.current.clear();
      unlistedSessions.current.clear();
      selectionRequest.current=null;
      listRevision.current++;
      clearDetailRead();
      setListReadError('');
      setStreamError('');
      setSelectionError('');
      clearMessageRefresh();
      setError(pairingExpiredMessage);
      setAuthenticated(false);
    }
    window.addEventListener(pairingExpiredEvent, onPairingExpired);
    return () => window.removeEventListener(pairingExpiredEvent, onPairingExpired);
  }, []);

  useEffect(()=>{
    const code=launchPairing.current;
    if(code){history.replaceState(null,'',location.pathname);pair(code).then(()=>setAuthenticated(true)).catch(e=>{setError(String(e));setAuthenticated(false);});}
  },[]);
  useEffect(()=>{imageRef.current=images;},[images]);
  useEffect(()=>()=>{imageRef.current.forEach(i=>URL.revokeObjectURL(i.url));},[]);
  async function retryCatalog(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    const revision = pairingRevision.current;
    const sid = currentID.current;
    const keyboard = event.detail === 0;
    try {
      await refreshModels();
    } catch (error) {
      if (revision === pairingRevision.current) setCatalogError(String(error));
      return;
    }
    if (!keyboard) return;
    requestAnimationFrame(() => {
      if (revision !== pairingRevision.current || sid !== currentID.current ||
          button.isConnected || document.activeElement !== document.body) return;
      (retryConnection.current ?? modelSelect.current)?.focus();
    });
  }
  async function refreshModels(controller = new AbortController()){
    const request = Symbol();
    catalogRequest.current = request;
    try {
      const p=await readWorkspace('/preflight', controller);
      if (catalogRequest.current !== request) return;
      const release = p?.release;
      setRelease(typeof release?.version === 'string' && release.version.trim()
        ? { version: release.version, commit: typeof release.commit === 'string' && release.commit.trim() ? release.commit : null }
        : null);
      const notices = p?.dependencies?.messages;
      setDependencyMessages(Array.isArray(notices)
        ? notices.filter(item => typeof item === 'string' && item.trim())
        : []);
      setProtocolWarning(p?.conversation_protocol===1?'':'The running backend lacks the current conversation streaming protocol. Run blackbox restart and open its new pairing link, then reload this page.');
      let installed: {name:string}[] | undefined;
      const service = p?.ollama;
      let message = typeof service?.connected === 'boolean' &&
        typeof service.message === 'string' && service.message.trim()
        ? service.message : 'Could not verify the Ollama connection. Retry the connection.';
      if(service?.connected === true){
        try {
          const catalog = await readWorkspace('/models', controller);
          if (Array.isArray(catalog) && catalog.every(row =>
            validModelName(row?.name) && row.name.trim().length > 0
          ) && new Set(catalog.map(row => row.name)).size === catalog.length) {
            installed = catalog;
          } else {
            message = 'Could not verify the model list. Retry the connection.';
          }
        } catch(e) {
          if(controller.signal.aborted || e instanceof ApiConnectionError) throw e;
          message=String(e);
        }
      }
      if (catalogRequest.current !== request) return;
      setConnected(installed!==undefined);
      setCatalogError('');
      setConnection({message, reachable: service?.connected === true});
      setModels(installed ?? []);
      const alternatives=installed?.map(model=>model.name) ?? [];
      setCurrent((old:any)=>{
        if(!old)return old;
        const model_availability=!installed
          ? {status:'unknown',message,alternatives}
          : alternatives.includes(old.model)
            ? {status:'available'}
            : {status:'missing',message:`Saved model ${old.model} is unavailable. Select an installed alternative explicitly.`,alternatives};
        return {...old,model_availability};
      });
      return installed === undefined ? message : null;
    } catch (error) {
      if (catalogRequest.current === request) throw error;
    } finally {
      if (catalogRequest.current === request) catalogRequest.current = null;
    }
  }
  useEffect(() => {
    if (!authenticated || !needsCatalogRefresh) return;
    let disposed = false;
    let timeout: ReturnType<typeof setTimeout>;
    let attempts = 0;
    async function retryCatalog() {
      if (document.visibilityState === 'visible' && !catalogRequest.current) {
        attempts++;
        await refreshModels().catch(() => {});
      }
      if (!disposed && attempts < 3) timeout = setTimeout(retryCatalog, 5000);
    }
    timeout = setTimeout(retryCatalog, 5000);
    return () => {
      disposed = true;
      clearTimeout(timeout);
    };
  }, [authenticated, needsCatalogRefresh]);

  async function loadSessions({createdID, requireRows = false, controller}: {createdID?: string; requireRows?: boolean; controller?: AbortController} = {}){
    const revision=++listRevision.current;
    try {
      const list=await readWorkspace('/sessions', controller);
      if(revision===listRevision.current){
        if (!Array.isArray(list) ||
            list.some(row => typeof row?.id !== 'string' || !row.id.trim()) ||
            new Set(list.map(row => row.id)).size !== list.length) {
          throw new Error('Could not verify the session list. Refresh or reconnect the workspace.');
        }
        const remaining = list.filter(row => !removedSessions.current.has(row.id));
        if (((list.length || requireRows) && !remaining.length) ||
            (createdID && !remaining.some(row => row.id === createdID))) {
          // A stale response is not proof that the workspace is empty.
          throw new Error('The session list is out of date. Refresh it again.');
        }
        return remaining;
      }
    }catch(e){
      if(revision===listRevision.current)throw e;
    }
    // Superseded responses must not be mistaken for an empty workspace.
    return undefined;
  }
  const sessionLimit = 200;
  function visibleSessions(rows: any[], previous: any[]) {
    const limit = sessionLimit;
    if (rows.length < limit) return rows;
    const activeID = currentID.current;
    const visible = rows.slice(0, limit);
    const activeIndex = rows.findIndex(row => row.id === activeID);
    if (activeIndex >= limit) visible[limit - 1] = rows[activeIndex];
    if (activeIndex < 0 && activeID && !removedSessions.current.has(activeID)) {
      // A full server page may no longer contain the oldest open session.
      const active = previous.find(row => row.id === activeID);
      if (active) visible[limit - 1] = active;
    }
    return visible;
  }
  function applySessionList(list: any[]) {
    for (const row of list) unlistedSessions.current.delete(row.id);
    const missing = Array.from(unlistedSessions.current.values()).reverse();
    setSessions(previous => visibleSessions([...missing, ...list], previous));
    setListReadError('');
    setCreatedListIssue(issue => issue && list.some(row => row.id === issue.id) ? null : issue);
  }
  async function refreshSessions(options?: Parameters<typeof loadSessions>[0]){
    const list = await loadSessions(options);
    if (list) applySessionList(list);
  }
  function clearDetailRead(){
    detailRevision.current++;
    setDetailReadError('');
  }
  function applySnapshot(snapshot:any){
    clearDetailRead();
    setCurrent(reconciled(snapshot));
  }
  // Completion reads can finish after navigation or a newer snapshot.
  // Keep their failures separate from warnings about an unconfirmed write.
  async function refreshBackground(sid:string, target:'session'|'session list', signal?:AbortSignal){
    const pairing = pairingRevision.current;
    const active=()=>pairing === pairingRevision.current && paired() && currentID.current===sid && !signal?.aborted;
    if(!active())return;
    if(target==='session list'){
      try { await refreshSessions(); }
      catch(e){if(active())setListReadError(String(e));}
      return;
    }
    const revision=++detailRevision.current;
    try {
      const snapshot=await readSession(sid);
      if(active() && revision===detailRevision.current)applySnapshot(snapshot);
    }catch(e){
      if(active() && revision===detailRevision.current)setDetailReadError(String(e));
    }
  }
  function finishKeyboardRetry() {
    if (focusAfterRetry.current && document.activeElement === reconnectButton.current) {
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && paired()) composer.current?.focus();
      });
    }
    focusAfterRetry.current = false;
  }
  async function select(sid:string, {propagate=false, created=false, controller}: {propagate?: boolean; created?: boolean; controller?: AbortController}={}){
    if (!propagate) navigationRevision.current++;
    const request={sid};
    selectionRequest.current=request;
    try {
      const value=await readSession(sid, {controller});
      if(request!==selectionRequest.current)return;
      // Successful navigation resolves read errors, never an uncertain write.
      setSelectionError('');
      clearMessageRefresh();
      finishKeyboardRetry();
      setStartupError(null);
      if(currentID.current!==sid){
        clearExport();
        clearImages();
        setModelError('');
        setListReadError('');
      } else if (value.id === sid && value.model) {
        // Do not dismiss a newer failure that arrived while this read was pending.
        setModelError(previous => previous === modelError ? '' : previous);
      }
      startupSessionID.current = undefined;
      currentID.current=sid;
      follow.current=true;
      applySnapshot(value);
      setEvents(value.events);
      setText(draft.current[sid] || '');
      panels.closeDrawer('sessions');
    }catch(e){
      if(request!==selectionRequest.current || !paired())return;
      const message=created
        ? `Session created, but it could not be opened. Select it in Sessions to try again. ${String(e)}`
        : String(e);
      if(propagate)throw created ? new Error(message) : e;
      panels.closeDrawer('sessions');
      setSelectionError(message);
    }finally{
      if(request===selectionRequest.current)selectionRequest.current=null;
    }
  }
  async function create(propagate=false){
    if (creatingRef.current) return;
    const request={sid:null};
    creatingRef.current = request;
    creationAttempted.current = true;
    setCreating(true);
    selectionRequest.current=request;
    let confirmed = false;
    try {
      const session = await createSession();
      confirmed = true;
      if (creatingRef.current !== request) return;
      if (propagate) startupSessionID.current = session.id;
      // A newer list may replace the creation read before it settles.
      unlistedSessions.current.set(session.id, session);
      try {
        await refreshSessions({createdID: session.id});
        if (unlistedSessions.current.has(session.id)) {
          throw new Error('The latest session list has not confirmed the saved row.');
        }
      }catch(e){
        // The POST succeeded. Keep its saved row reachable without retrying the write.
        if (creatingRef.current !== request) return;
        if(!paired())throw e;
        if (!unlistedSessions.current.has(session.id)) return;
        setSessions(old=>visibleSessions([session,...old.filter(row=>row.id!==session.id)], old));
        setCreatedListIssue({id: session.id, message: String(e)});
      }
      if(selectionRequest.current===request)await select(session.id,{propagate,created:true});
    }catch(e){
      if (creatingRef.current !== request) return;
      if (propagate && confirmed) throw e;
      if (propagate) {
        // Reconnecting an empty workspace would submit another creation request.
        if (focusAfterRetry.current && document.activeElement === reconnectButton.current) {
          requestAnimationFrame(() => {
            if (document.activeElement === document.body && paired()) {
              creationNotice.current?.querySelector('button')?.focus();
            }
          });
        }
        setStartupError(null);
        focusAfterRetry.current = false;
      }
      if (selectionRequest.current === request) panels.closeDrawer('sessions');
      showCreationError(String(e));
    }finally{
      if (creatingRef.current === request) {
        creatingRef.current = null;
        setCreating(false);
      }
      if(selectionRequest.current===request)selectionRequest.current=null;
    }
  }
  useEffect(()=>{
    if(!authenticated)return;
    let disposed=false;
    const startup = new AbortController();
    const navigation = navigationRevision.current;
    let step: 'configuration' | 'list' | 'detail' = 'configuration';
    let configurationReady = false;
    setCheckingCatalog(true);
    setStartingWorkspace(true);
    (async()=>{
      try {
        const config=await readWorkspace('/config', startup);
        if(disposed)return;
        if (!validPreferences(config)) throw new Error('Invalid preferences from GET /api/config. Reconnect to try again.');
        // A concurrent save may have already replaced this snapshot.
        setPrefs((current: any) => current === prefs ? config : current);
        await refreshModels(startup);
        if(disposed)return;
        setCheckingCatalog(false);
        configurationReady = true;
        if (currentID.current) {
          finishKeyboardRetry();
          setStartupError(null);
          return;
        }
        step = 'list';
        const recoveryID = startupSessionID.current ?? createdListIssue?.id;
        const list=await loadSessions({
          controller: startup, requireRows: sessions.length > 0, createdID: recoveryID
        });
        if(disposed || !list || navigation !== navigationRevision.current)return;
        applySessionList(list);
        setCheckResult('');
        step = 'detail';
        if(list.length) await select(recoveryID ?? list[0].id,{propagate:true, controller:startup});
        else if (!creationAttempted.current) await create(true);
        else setStartupError({step: 'list', message: emptyReconnectMessage});
      } catch (error) {
        if (disposed) return;
        setCheckingCatalog(false);
        if (step === 'configuration') setConfigurationError(String(error));
        else if (navigation === navigationRevision.current) setStartupError({step, message: String(error)});
      }
      finally {
        if (!disposed) {
          if (configurationReady) setConfigurationError('');
          retryPending.current = false;
          setStartingWorkspace(false);
          setReconnecting(false);
        }
      }
    })();
    return ()=>{disposed=true; startup.abort();};
  },[authenticated,startupGeneration]);
  useEffect(()=>{
    if(!authenticated)return;
    // iOS may suspend fetch without a disconnect notification. On foreground,
    // replace the reader and reconcile from the server without posting work.
    const restore=()=>{if(currentID.current && document.visibilityState==='visible')reconnect(n=>n+1);};
    window.addEventListener('online',restore);
    document.addEventListener('visibilitychange',restore);
    return ()=>{
      window.removeEventListener('online',restore);
      document.removeEventListener('visibilitychange',restore);
    };
  },[authenticated]);
  useEffect(()=>{
    if(!authenticated || !current?.id)return;
    const sid=current.id;
    const controller=new AbortController();
    const after=Math.max(0,...events.map(e=>e.event_id));
    setStreamError('');
    const restoreSnapshot=async (signal:AbortSignal)=>{
      const snapshot=await readSession(sid, {signal});
      if(currentID.current!==sid || signal.aborted)return;
      applySnapshot(snapshot);
      setEvents(old=>mergeJournal(old,snapshot.events));
    };
    streamEvents(sid,after,e=>{
      if(currentID.current!==sid)return;
      setEvents(old=>old.some(item=>item.event_id===e.event_id)?old:[...old,e].slice(-2000));
      if(e.type==='yolo_changed' && typeof e.enabled==='boolean')
        setCurrent((old:any)=>old?.id===sid?{...old,yolo_enabled:e.enabled}:old);
      if(e.type==='approval_required')panels.revealApproval();
      if(e.type==='run_started'){transition.current={sid,event_id:e.event_id,status:'running'};setCurrent((old:any)=>old?.id===sid?{...old,status:'running'}:old);}
      if(['run_finished','run_failed','run_cancelled'].includes(e.type)) {
        transition.current={sid,event_id:e.event_id,status:e.type==='run_failed'?'failed':e.type==='run_cancelled'?'cancelled':e.reason};
        setCurrent((old:any)=>old?.id===sid?{...old,status:e.type==='run_failed'?'failed':e.type==='run_cancelled'?'cancelled':e.reason}:old);
        void refreshBackground(sid,'session',controller.signal);
        void refreshBackground(sid,'session list',controller.signal);
      }
    },controller.signal,setStreamError,restoreSnapshot,streamGeneration>0);
    return ()=>controller.abort();
  },[authenticated,current?.id,streamGeneration]);
  useEffect(()=>{if(follow.current)transcript.current?.scrollTo({top:transcript.current.scrollHeight});},[current?.messages,events.at(-1)?.event_id]);

  const assessmentDraft = useRef<Record<string, string>>({});
  function changeText(value:string) {
    setInputError(issue=>issue?.kind==='paste'?null:issue);
    setText(value);
    if (current) {
      draft.current[current.id] = value;
      if (!value.trim()) delete assessmentDraft.current[current.id];
    }
  }
  function clearImages(submitted?: DraftImage[]) {
    // A receipt only covers the exact preview objects in its request.
    const retained: DraftImage[] = [];
    for (const image of pendingImages.current) {
      if (!submitted || submitted.includes(image)) URL.revokeObjectURL(image.url);
      else retained.push(image);
    }
    if (!retained.length) setInputError(null);
    replaceImages(retained);
  }
  function resumeEditing(event:MouseEvent) {
    // Keyboard and assistive clicks have no pointer click count.
    if(event.detail===0)composer.current?.focus();
  }
  function removeImage(image:DraftImage) {
    URL.revokeObjectURL(image.url);
    replaceImages(pendingImages.current.filter(item=>item!==image));
    setInputError(issue=>issue?.kind==='count'?null:issue);
  }
  function checkAttachmentAvailability(action: 'paste' | 'attach') {
    if (!canAttach && current && !draftLocked) {
      const reason = action === 'paste' ? 'Paste cancelled.' : 'Images were not attached.';
      setInputError({kind:'file', message:reason + ' Try again after the run finishes.'});
    }
    return canAttach;
  }
  function addFiles(files:File[], requireAll=false) {
    if (!files.length || !checkAttachmentAvailability('attach')) return false;
    // A mixed paste must succeed as a whole before we create URLs or replace selected text.
    const accepted:File[]=[];
    let warning:InputError|null=null;
    for(const file of files){
      const issue=attachmentError(file,pendingImages.current.length+accepted.length);
      if(!issue)accepted.push(file);
      else {
        if (!warning) {
          const position = accepted.length + 1;
          warning = files.length === 1 ? issue : {
            ...issue, message: `File ${position} of ${files.length}. ${issue.message}`,
          };
        }
        if(requireAll || issue.kind==='count')break;
      }
    }
    if (warning && files.length > 1) {
      const skipped = files.length - accepted.length;
      const summary = requireAll ? 'Nothing was pasted.' :
        `Skipped ${skipped} ${skipped === 1 ? 'file' : 'files'}.`;
      warning = {...warning, message: `${summary} ${warning.message}`};
    }
    setInputError(previous=>warning ?? (previous?.kind==='paste'?previous:null));
    if(!accepted.length || (requireAll && warning))return false;
    const additions: DraftImage[] = [];
    try {
      for (const file of accepted) additions.push({file, url: URL.createObjectURL(file)});
    } catch {
      for (const image of additions) URL.revokeObjectURL(image.url);
      setInputError({kind:'file', message:'Could not preview the selected images. Try again.'});
      return false;
    }
    replaceImages([...pendingImages.current,...additions]);
    return true;
  }
  function clearMessageRefresh(){
    messageReadRevision.current++;
    setMessageRefreshError('');
  }
  // A receipt confirms the write. Recovery may only repeat the reads.
  async function refreshAfterMessage(sid:string){
    // An inactive receipt must not clear another session's recovery notice.
    if (currentID.current === sid) clearMessageRefresh();
    const revision=messageReadRevision.current;
    const active=()=>paired() && currentID.current===sid && revision===messageReadRevision.current;
    let target='session';
    try {
      if(active()){
        const snapshot=await readSession(sid);
        if(!active())return;
        applySnapshot(snapshot);
      }
      target='session list';
      if(paired())await refreshSessions({requireRows: true});
    }catch(e){
      if(active())setMessageRefreshError(`Message saved. Could not refresh the ${target}. ${String(e)}`);
    }
  }
  async function submissionError(sid:string, revision:number, error:unknown) {
    if (revision !== pairingRevision.current || currentID.current !== sid) return;
    setError(String(error));
    if (error instanceof SessionChangedError) {
      await Promise.all([refreshBackground(sid, 'session'), refreshBackground(sid, 'session list')]);
    }
  }
  async function send(e?:Event,instruction?:string){
    const message=instruction ?? draft.current[current?.id] ?? text;
    const fromComposer=instruction===undefined;
    const attachments=fromComposer?pendingImages.current:[];
    e?.preventDefault();
    if (submissionBlocked || (!message.trim() && !attachments.length)) return;
    if (attachments.length && capability?.vision !== true &&
        !models.some(m => m.name === prefs?.vision_model && m.vision === true)) {
      const diagnostic = capability?.probes?.diagnostics?.vision?.message;
      setError(typeof diagnostic === 'string' && diagnostic.trim() ? diagnostic :
        capability?.vision_advertised === true
          ? 'Vision is advertised but not verified. Open Settings and select Probe capabilities.'
          : 'The selected model does not advertise vision. Select a vision-capable model.');
      return;
    }
    const revision = pairingRevision.current;
    const sid=current.id;
    if (!setSending(sid, true)) return;
    clearMessageRefresh();
    setError('');
    const form=new FormData();
    form.append('text',message);
    form.append('expected_model',current.model);
    if (fromComposer && assessmentDraft.current[sid]) form.append('assessment_id', assessmentDraft.current[sid]);
    attachments.forEach(image=>form.append('images',image.file));
    try {
      await submitMessage(sid,form);
      if (revision !== pairingRevision.current) return;
      if(fromComposer){
        const unchanged = (draft.current[sid] ?? "") === message;
        if (unchanged) delete draft.current[sid];
        delete assessmentDraft.current[sid];
        if(currentID.current===sid){
          if (unchanged) setText('');
          clearImages(attachments);
        }
      }
      await refreshAfterMessage(sid);
    }catch(e){await submissionError(sid, revision, e);}
    finally{if (revision === pairingRevision.current) setSending(sid, false);}
  }
  async function stop(){
    if (!current || stopping) return;
    const sid = current.id;
    const revision = pairingRevision.current;
    if (!setStopping(sid, true)) return;
    setError('');
    try {
      await api(`/sessions/${sid}/cancel`, { method: 'POST' });
      if (revision === pairingRevision.current) await refreshBackground(sid, 'session');
    } catch (e) {
      if (revision === pairingRevision.current && paired() && currentID.current === sid) setError(String(e));
    } finally {
      if (revision === pairingRevision.current) setStopping(sid, false);
    }
  }
  async function model(value:string){
    if (!current || busy || deleting || pendingModel) return;
    const revision = pairingRevision.current;
    const sid=current.id;
    setModelError('');
    setPendingModels(old => ({...old, [sid]: value}));
    try {
      const updated=await api(`/sessions/${sid}`,{method:'PATCH',body:JSON.stringify({model:value})});
      if (revision !== pairingRevision.current) return;
      if (updated?.id !== sid || updated.model !== value) {
        throw new Error("Could not confirm the model change. Reopen this session to check the saved model before sending.");
      }
      setCurrent((old:any)=>old?.id===sid?{...old,model:updated.model,model_availability:{status:'available'}}:old);
    } catch (e) {
      if (revision === pairingRevision.current && currentID.current === sid && paired()) setModelError(String(e));
      return;
    } finally {
      if (revision === pairingRevision.current) setPendingModels(old => {
        const next = {...old};
        delete next[sid];
        return next;
      });
    }
    if (currentID.current === sid) await refreshBackground(sid, 'session list');
  }
  async function restoreAfterDeletion(createIfEmpty: boolean) {
    try {
      const list = await loadSessions();
      // Manual navigation takes precedence over automatic fallback.
      if (!list || currentID.current || selectionRequest.current) return;
      applySessionList(list);
      if (list.length) await select(list[0].id);
      else if (createIfEmpty) await create();
    } catch (e) {
      if (paired() && !currentID.current && !selectionRequest.current) {
        setListReadError(String(e));
      }
    }
  }
  async function retryDeletedList(event: MouseEvent) {
    const button = event.currentTarget as HTMLButtonElement;
    const revision = pairingRevision.current;
    const keyboard = event.detail === 0;
    await restoreAfterDeletion(false);
    if (!keyboard) return;
    requestAnimationFrame(() => {
      if (revision !== pairingRevision.current || button.isConnected || document.activeElement !== document.body) return;
      const input = composer.current;
      if (input && !input.disabled) input.focus();
      else sessionsToggle.current?.focus();
    });
  }
  async function removeSession(){
    if (!current || deleting || busy) return;
    const sid=current.id;
    const revision = pairingRevision.current;
    if (!setDeleting(sid, true)) return;
    try {
      await deleteSession(sid);
      if (revision !== pairingRevision.current) return;
      // Clear confirmed deletions even when the follow-up list request fails.
      removedSessions.current.add(sid);
      unlistedSessions.current.delete(sid);
      setCreatedListIssue(issue => issue?.id === sid ? null : issue);
      delete draft.current[sid];
      delete assessmentDraft.current[sid];
      listRevision.current++;
      setSessions(old=>old.filter(session=>session.id!==sid));
      if(selectionRequest.current?.sid===sid)selectionRequest.current=null;
      if(currentID.current!==sid)return;

      clearExport();
      currentID.current='';
      clearDetailRead();
      setListReadError('');
      clearMessageRefresh();
      setCurrent(null);
      setEvents([]);
      setStreamError('');
      setText('');
      clearImages();
      if(selectionRequest.current)return;

      await restoreAfterDeletion(true);
    }catch(e){if (revision === pairingRevision.current) setError(String(e));}
    finally { if (revision === pairingRevision.current) setDeleting(sid, false); }
  }
  async function exportSession() {
    if (!current || pendingExport.current) return;
    const sid = current.id;
    const request = new AbortController();
    pendingExport.current = request;
    setExporting(true);
    setExportError('');
    const active = () => paired() && currentID.current === sid && pendingExport.current === request;
    try {
      const result = await readSessionExport(sid, request.signal);
      if (!active()) return;
      const blob = new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url;
        link.download = 'blackbox-session.json';
        link.click();
      } finally {
        // Leave time for the browser to start the download before releasing the URL.
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (e) {
      if (active()) setExportError(String(e));
    } finally {
      if (pendingExport.current === request) {
        if (document.activeElement === cancelExport.current) tools.trigger.current?.focus();
        pendingExport.current = null;
        setExporting(false);
      }
    }
  }
  async function retry(){
    if (submissionBlocked) return;
    const revision = pairingRevision.current;
    const sid=current.id;
    if (!setSending(sid, true)) return;
    setError('');
    try {
      const reviewed = current.latest_user_message_id === undefined
        ? current.messages.findLast((row:any)=>row.role === "user")?.id ?? null
        : current.latest_user_message_id;
      await retryMessage(sid, current.model, reviewed);
      if (revision !== pairingRevision.current) return;
      await Promise.all([refreshBackground(sid, 'session'), refreshBackground(sid, 'session list')]);
    } catch (e) {
      if (paired()) await submissionError(sid, revision, e);
    } finally {
      if (revision === pairingRevision.current) setSending(sid, false);
    }
  }
  const scope=current?.scope;
  const expired=typeof scope?.expires_at==='number' && Date.now()>=scope.expires_at*1000;
  const lastScopeEvent=events.findLast(event=>['scope_required','scope_saved','run_started'].includes(event.type));
  const requiresScope=lastScopeEvent?.type==='scope_required' || (current?.status==='needs_access' &&
    !scope && events.some(event=>event.run_id===lastRun && /authoriz|scope/i.test(event.message || '')));
  function openScope() {
    metadata.setOpen(false);
    setDialog('scope');
  }
  const secondaryActions = [
    {label:'Workspace objective', action:()=>setWorkspaceOpen(!workspaceOpen)},
    {label:'Command diagnostics', action:()=>setDiagnosticsOpen(!diagnosticsOpen)},
    {label:'HTTP evidence review', action:()=>setHttpReviewOpen(!httpReviewOpen)},
    {label:'Report browser', action:()=>setReportBrowserOpen(!reportBrowserOpen)},
    {label:'Defensive assessment', action:()=>setAssessmentOpen(!assessmentOpen)},
    {label:'Retry last message', action:retry, disabled:submissionBlocked},
    {label:'Export', action:exportSession, disabled:exporting},
    {label:'Delete session', action:()=>{if(window.confirm('Delete this session and its saved evidence?')) void removeSession();}, disabled:busy},
  ];
  if(!authenticated)return <main class="pair-screen"><h1 class="wordmark">&gt; BLACKBOX_</h1><p>Open the one-use pairing link printed in the server terminal.</p><p>Expired link? Run <code>blackbox pair</code> to generate a new one.</p>{error&&<p role="alert" class="error">{error}</p>}<form onSubmit={e=>{e.preventDefault();pair(pairCode).then(()=>{setError('');setPairCode('');setAuthenticated(true);}).catch(e=>setError(String(e)));}}><label class="field">Pairing code<input value={pairCode} onInput={e=>setPairCode(e.currentTarget.value)} autoComplete="off"/></label><button class="primary">Pair tab</button></form></main>;
  return <main ref={workbench} class={`workbench ${prefs?.visual_effects?'effects':''}`}>
    <header class="topbar">
      <button ref={sessionsToggle} class="panel-toggle" aria-controls="workspace-sessions" aria-expanded={panels.expanded('sessions')}
        title={panels.expanded('sessions') ? 'Hide Sessions' : 'Open Sessions'} onClick={event=>panels.toggle('sessions',event.currentTarget)}>Sessions</button>
      <span class="wordmark">&gt; BLACKBOX_</span><span class="connection"><span class={`led ${!checkingCatalog && connected?'connected':''}`}/>{checkingCatalog?'CHECKING OLLAMA…':connected?'OLLAMA CONNECTED':connection.reachable?'MODEL LIST UNAVAILABLE':'OLLAMA UNAVAILABLE'}</span>
      <label class="sr-only" for="model">Model</label><select ref={modelSelect} id="model" disabled={busy||deleting||!current||!!pendingModel} value={pendingModel || current?.model} onChange={e=>model(e.currentTarget.value)}>{current&&!models.some(m=>m.name===current.model)&&<option value={current.model} disabled>{current.model}</option>}{models.map(m=><option value={m.name}>{m.name}</option>)}</select>
      <button class="panel-toggle" aria-controls="workspace-activity" aria-expanded={panels.expanded('activity')}
        title={awaitingApproval ? 'Action awaiting approval' : panels.expanded('activity') ? 'Hide Live Activity' : 'Open Live Activity'}
        onClick={event=>panels.toggle('activity',event.currentTarget)}>Activity{awaitingApproval&&<span class="panel-pending" aria-label="Action awaiting approval" />}</button>
      {prefs?.ez && <button type="button" class="ez-indicator" aria-label="Disable EZ mode"
        title="EZ — Simplified autonomous operation" aria-pressed="true" disabled={busy}
        aria-disabled={busy || disabling || disableConfirmed} aria-busy={disabling} onClick={disableEZ}>EZ</button>}
      <button ref={settingsOpener} disabled={busy || !prefs} aria-disabled={busy || !prefs || savingSettings || disabling || checkingPreferences || !!preferenceError} onClick={()=>{
        if (!settingsRequest.current && !disableRequest.current && !needsPreferenceRead.current) setDialog('settings');
      }}>Settings</button>
      {(disableConfirmed || checkingPreferences) && <span role="status">Verifying settings…</span>}
      {savingSettings && dialog !== 'settings' && <span role="status">Saving settings…</span>}
    </header>
    <div class="panes" ref={panels.panes}>
      <aside id="workspace-sessions" tabIndex={-1} class={`sessions ${panels.drawerOpen('sessions')?'open':''}`} aria-label="Sessions"><div class="pane-title">[ SESSIONS ]<button class="drawer-close" onClick={()=>panels.closeDrawer('sessions')}>Close</button></div><button class="new-session" disabled={startingWorkspace || sending || creating} onClick={()=>create()}>+ New session</button><div class="session-list">{sessions.map(s=><button key={s.id} aria-current={current?.id===s.id ? 'true' : undefined} class={`session-row ${current?.id===s.id?'active':''}`} onClick={()=>select(s.id)}><span>{s.title}</span><small>{s.status} · {s.model}</small></button>)}<footer>ROOTLESS // LOCAL FIRST<br/>Tools execute on this host.</footer></div></aside>
      <PanelDivider side="sessions" workspace={panels} />
      <section class="chat" aria-label="Chat">
        <div class="terminal-heading" ref={metadata.root}>
          <div class="pane-title">
            <button class="metadata-trigger" type="button" ref={metadata.trigger} aria-label="Terminal / Chat"
              aria-expanded={metadata.open} aria-controls="terminal-metadata" onClick={()=>metadata.setOpen(!metadata.open)}>
              TERMINAL / CHAT <span aria-hidden="true">{metadata.open?'▴':'▾'}</span>
            </button>
            {awaitingApproval && !panels.expanded('activity')
              ? <button id="review-approval" class="review-approval" type="button" aria-controls="workspace-activity" onClick={event=>panels.toggle('activity',event.currentTarget)}>Awaiting approval</button>
              : state!=='Ready' || sending ? <span class={`caret ${busy?'active':''}`}>{sending?'Thinking':state}</span> : null}
          </div>
          {metadata.open && <div class="scope-strip" id="terminal-metadata" role="region" aria-label="Terminal metadata">
            {!prefs?.ez && <div class="row"><span>TARGET {scope?.allowed_targets?.join(', ') || 'NONE — authorization required for network tools'}</span>
              <button disabled={!current||busy} onClick={openScope}>Scope</button></div>}
            <div>{expired?'AUTHORIZATION EXPIRED':scope?.authorization_attested?'ATTESTED':'NO SCOPE'} · {usedCalls}/{prefs?.max_tool_calls || 20} tool calls/run · {prefs?.mode==='manual'?'MANUAL':'AUTO SAFE'}</div>
            {current&&<div>{modelStatus}</div>}
            {dependencyMessages.length>0&&<details><summary>Dependency capabilities ({dependencyMessages.length} unavailable)</summary>{dependencyMessages.map(message=><p>{message}</p>)}</details>}
          </div>}
        </div>
        {(expired || requiresScope) && <div class="scope-warning" role="status">
          {expired?'Target authorization expired.':lastScopeEvent?.reason || 'This action requires an authorized target.'}
          <button type="button" disabled={busy} onClick={openScope}>Review scope</button>
        </div>}
        {current && workspaceOpen && <WorkspaceObjective key={current.id} sid={current.id}
          events={events.filter(event => event.type === 'workspace_objective_updated')}
          close={() => setWorkspaceOpen(false)} />}
        {current && diagnosticsOpen && <CommandDiagnostics key={current.id} sid={current.id} events={events}
          close={() => setDiagnosticsOpen(false)} />}
        {current && httpReviewOpen && <DefensiveHTTPReview key={current.id} sid={current.id}
          eventID={events.findLast(event => ['run_finished', 'scope_saved', 'defensive_http_review_saved'].includes(event.type))?.event_id}
          close={() => setHttpReviewOpen(false)} />}
        {current && reportBrowserOpen && <ReportBrowser key={current.id} sid={current.id} manual={prefs?.mode === 'manual'}
          vision={capability?.vision === true} hide={() => setReportBrowserOpen(false)} />}
        {current && assessmentOpen && <DefensiveAssessment key={current.id} sid={current.id}
          events={events.filter(event => ['run_finished', 'scope_saved', 'defensive_assessment_updated'].includes(event.type))}
          manual={prefs?.mode === 'manual'}
          prepare={(id, url) => {
            if (prefs?.mode !== 'manual' || busy || deleting || text.trim() || images.length) return false;
            assessmentDraft.current[current.id] = id;
            changeText(`Read the HTTP headers at ${url} with one HEAD request.`);
            return true;
          }}
          close={() => setAssessmentOpen(false)} />}
        <div class="transcript" ref={transcript} onScroll={e=>{const el=e.currentTarget;follow.current=el.scrollHeight-el.scrollTop-el.clientHeight<80;}}>
          {checkingCatalog && <div role="status">Checking model availability…</div>}
          {showConnection && <div class="banner" role="status">
            {connected ? <>No models are installed. Install a model, then retry the connection.
              <p><code>ollama pull qwen3.5:4b</code></p></>
              : <>{connection.message}{!connection.reachable && !/ollama +serve/i.test(connection.message) && <p>Start Ollama with <code>ollama serve</code>.</p>}</>}
            <RecoveryButton buttonRef={retryConnection} label="Retry connection" recover={retryCatalog}/>
          </div>}
          {availability?.status!=='available'&&availabilityMessage&&
            !(showConnection && !connected && availabilityMessage === connection.message && !alternativeNames) &&<div class="banner error" role="alert">{availabilityMessage}{alternativeNames&&<p>Installed alternatives: {alternativeNames}</p>}{canRefreshModel&&<RecoveryButton label="Refresh models" recover={retryCatalog}/>}</div>}
          {events.some(e=>e.type==='target_context_changed')&&<div class="banner" role="status">Target or authorization changed. Earlier messages retain historical evidence; they are not current findings for the new target.</div>}
          {current?.task_goal&&<details class="goal-status" open><summary>Objective: {current.task_goal.status} · Target {current.task_goal.target}</summary><p>{current.task_goal.instruction}</p><small>{goalPhase?.phase || current.task_goal.phase} · {current.task_goal.verified_findings?.length || 0} observations · {goalPhase?.budget?.tool_calls_remaining ?? current.task_goal.budget?.tool_calls_remaining ?? '—'} tool calls remaining</small>{!busy&&!deleting&&current.task_goal.status!=='completed'&&<button type="button" onClick={()=>send(undefined,'Continue task')}>Continue goal</button>}</details>}
          {displayMessages.length?<Messages sid={current.id} messages={displayMessages} events={events}/>:<div class="empty"><div class="mark">[ &gt;_ ]</div><h1>READY // WAITING FOR INPUT</h1><p>Chat with a local model, paste a screenshot, or configure an authorized lab scope. Every executed tool leaves a visible evidence record.</p></div>}
          {protocolWarning&&<div class="banner error" role="alert">{protocolWarning}</div>}
          {startupError&&<div class="banner error" role="alert">{startupError} <button ref={reconnectButton} aria-disabled={reconnecting || creating || checkingSaved}
            aria-busy={reconnecting} onClick={reconnectWorkspace}>Reconnect workspace</button></div>}
          {streamError&&<div class="banner error" role="status">{streamError} <button onClick={()=>reconnect(n=>n+1)}>Reconnect live updates</button></div>}
          {deleting && <div class="banner" role="status">Deleting session…</div>}
          {busy&&<div class="generating" role="status"><span class="stream-cursor">▍</span>{state}</div>}
        </div>
        <div class="composer-area" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();addFiles(Array.from(e.dataTransfer?.files || []));}}>
          <div class="draft-extras">
            {panels.layoutWarning && <div class="banner">
              <span role="status">{panels.layoutWarning}</span>
              {(panels.canRetryRead || panels.canRetryLayout) && <RecoveryButton
                label={panels.canRetryRead ? 'Retry layout read' : 'Retry layout save'} recover={async event => {
                const button = event.currentTarget as HTMLButtonElement;
                await (panels.canRetryRead ? panels.retryRead() : panels.retryLayout());
                if (!button.isConnected && document.activeElement === document.body && paired()) resumeEditing(event);
              }}/>}
            </div>}
            {createdListIssue && <div class="banner error" role="alert">
              Session created. Could not refresh the session list. {createdListIssue.message}
              <RecoveryButton key={createdListIssue.id} label="Refresh session list" recover={async event=>{
                resumeEditing(event);
                try {
                  await refreshSessions({createdID: createdListIssue.id});
                } catch (error) {
                  setCreatedListIssue(issue => issue === createdListIssue ? {...issue, message: String(error)} : issue);
                }
              }}/>
              <button class="dismiss" aria-label="Dismiss creation refresh error" onClick={event=>{
                setCreatedListIssue(null);
                resumeEditing(event);
              }}>×</button>
            </div>}
            {creationError&&<div ref={creationNotice} class="banner error" role="alert">{creationError}
              <RecoveryButton label="Check saved sessions" disabled={creating || reconnecting} recover={checkSavedSessions}/>
              {checkResult && <span role="status">{checkResult}</span>}
              <button class="dismiss" onClick={e=>{showCreationError('');resumeEditing(e);}} aria-label="Dismiss creation error">×</button>
            </div>}
            {selectionError&&<div class="banner error" role="alert">{selectionError}
              <button class="dismiss" onClick={e=>{setSelectionError('');resumeEditing(e);}} aria-label="Dismiss session error">×</button>
            </div>}
            {exporting && <div class="banner">
              <span role="status">Preparing export…</span>
              <button ref={cancelExport} type="button" onClick={() => {
                clearExport();
                tools.trigger.current?.focus();
              }}>Cancel export</button>
            </div>}
            {exportError && <div class="banner error" role="alert">{exportError}
              <button type="button" class="dismiss" onClick={() => {
                setExportError('');
                tools.trigger.current?.focus();
              }} aria-label="Dismiss export error">×</button>
            </div>}
            {pendingModel&&<div role="status">Changing model to {pendingModel}…</div>}
            {modelError&&<div class="banner error" role="alert">{modelError}
              <button class="dismiss" onClick={e=>{
                setModelError('');
                if(e.detail===0)modelSelect.current?.focus();
              }} aria-label="Dismiss model error">×</button>
            </div>}
            {disableError && <div class="banner error" role="alert">{disableError}</div>}
            {preferenceError && <div class="banner error" role="alert">{preferenceError}
              <RecoveryButton label="Check current settings" disabled={disabling || checkingPreferences} recover={reconcilePreferences}/>
            </div>}
            {settingsError && dialog !== 'settings' && <div class="banner error" role="alert">{settingsError}
              <button class="dismiss" aria-label="Dismiss settings error" onClick={event=>{
                setSettingsError('');
                if (event.detail === 0) settingsOpener.current?.focus();
              }}>×</button>
            </div>}
            {catalogError && <div class="banner error" role="alert">{catalogError}
              <button class="dismiss" aria-label="Dismiss catalog error"
                onClick={e=>{setCatalogError('');resumeEditing(e);}}>×</button>
            </div>}
            {error&&<div class="banner error" role="alert">{error}<button class="dismiss" onClick={e=>{setError('');resumeEditing(e);}} aria-label="Dismiss error">×</button></div>}
            {current&&detailReadError&&<div class="banner error" role="alert">Could not refresh the session. {detailReadError}
              <RecoveryButton key={current.id} label="Refresh session" recover={e=>{
                resumeEditing(e);
                return refreshBackground(current.id,'session');
              }}/>
            </div>}
            {!current && listReadError && <div class="banner error" role="alert">
              Session deleted. Could not refresh the session list. {listReadError}
              <RecoveryButton label="Refresh session list" recover={retryDeletedList}/>
            </div>}
            {current&&listReadError&&<div class="banner error" role="alert">Could not refresh the session list. {listReadError}
              <RecoveryButton key={current.id} label="Refresh session list" recover={e=>{
                resumeEditing(e);
                return refreshBackground(current.id,'session list');
              }}/>
            </div>}
            {messageRefreshError&&current&&<div class="banner error" role="alert">{messageRefreshError}
              <button class="dismiss" onClick={e=>{clearMessageRefresh();resumeEditing(e);}} aria-label="Dismiss message refresh error">×</button>
              <button type="button" onClick={e=>{resumeEditing(e);void refreshAfterMessage(current.id);}}>Refresh session</button>
            </div>}
            {inputError&&<div class="banner error" role="alert">{inputError.message}
              <button class="dismiss" onClick={e=>{setInputError(null);resumeEditing(e);}} aria-label="Dismiss input error">×</button>
            </div>}
            {images.length>0 && <div class="attachments" aria-label={`${images.length} of 4 attachments`}>
              {images.map((image,index)=>{
                const name=image.file.name;
                const duplicate=images.some(other=>other!==image && other.file.name===name);
                const label=duplicate ? `${name}, attachment ${index+1} of ${images.length}` : name;
                return <div class="attachment" key={image.url}>
                  <img src={image.url} alt={`Preview ${label}`}/>
                  <small>{name}</small>
                  <small id={`draft-size-${index}`}>
                    {images.length > 1 && `${index+1} of ${images.length} · `}{Math.ceil(image.file.size/1024)} KiB
                  </small>
                  <button type="button" disabled={draftLocked} aria-label={`Remove ${label}`}
                    aria-describedby={`draft-size-${index}`}
                    onClick={e=>{removeImage(image);resumeEditing(e);}}>×</button>
                </div>;
              })}
              <small class="attachment-count">{images.length}/4</small>
            </div>}
          </div>
          <form class="composer" onSubmit={send}>
            <div class="composer-row">
              <DiagnosticConsent key={current?.id} sid={current?.id} enabled={current?.yolo_enabled}
                onChange={(sid,enabled)=>setCurrent((old:any)=>old?.id===sid?{...old,yolo_enabled:enabled}:old)}
                onError={setError} />
              <div class="tools-anchor" ref={tools.root}>
                <button class="icon-button tools-trigger" type="button" ref={tools.trigger} disabled={!current||deleting} aria-label="Session tools" title="Session tools" aria-expanded={tools.open} aria-controls="session-tools" onClick={()=>tools.setOpen(!tools.open)}><span aria-hidden="true">+</span></button>
                {tools.open && <div class="session-actions" id="session-tools" role="group" aria-label="Session tools">
                  {secondaryActions.map(item=><button key={item.label} type="button" disabled={!current || item.disabled} onClick={()=>{tools.setOpen(false); tools.trigger.current?.focus(); item.action();}}>{item.label}</button>)}
                </div>}
              </div>
            <label class="sr-only" for="composer">Message</label><textarea ref={composer} rows={1} id="composer" placeholder="$ Ask BlackBox…" value={text} maxLength={16000} disabled={!current||draftLocked} onInput={e=>changeText(e.currentTarget.value)} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}}}
              onPaste={e=>{
                const items=Array.from(e.clipboardData?.items || [])
                  .filter(item=>item.kind==='file'&&item.type.startsWith('image/'));
                const input=e.currentTarget;
                const pasted=e.clipboardData?.getData('text/plain').replace(/\r\n?/g,'\n') ?? '';
                const {selectionStart,selectionEnd}=input;
                if(pasted && input.value.length-(selectionEnd-selectionStart)+pasted.length>input.maxLength){
                  e.preventDefault();
                  setInputError({kind:'paste',message:`Paste cancelled. Keep the message within ${input.maxLength} characters.`});
                  return;
                }
                if(!items.length)return;
                e.preventDefault();
                if (!checkAttachmentAvailability('paste')) return;
                const files: File[] = [];
                try {
                  for (const item of items) {
                    const file = item.getAsFile();
                    if (!file) throw new Error('Unreadable clipboard image');
                    files.push(file);
                  }
                } catch {
                  setInputError({kind:'file', message:'Could not read the clipboard images. Try again.'});
                  return;
                }
                if(addFiles(files,!!pasted) && pasted){
                  input.setRangeText(pasted,selectionStart,selectionEnd,'end');
                  changeText(input.value);
                }
              }}/>
              <input ref={fileInput} disabled={!canAttach} hidden type="file" multiple accept="image/png,image/jpeg,image/webp" onChange={e=>{addFiles(Array.from(e.currentTarget.files || []));e.currentTarget.value='';}}/>
              <button class="icon-button attach" type="button" disabled={!canAttach} aria-label="Attach images" title="Attach images" onClick={()=>fileInput.current?.click()}>
                <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 13.5l7.2-7.2a2.1 2.1 0 0 1 3 3l-8.4 8.4a4 4 0 0 1-5.7-5.6l9-9a5.5 5.5 0 0 1 7.8 7.8l-9 9"/></svg>
              </button>
              {busy?<button class="stop" type="button" disabled={stopping} onClick={stop}>STOP</button>:<button class="primary" disabled={submissionBlocked || (!text.trim() && !images.length)}>RUN</button>}
            </div>
          </form>
        </div>
      </section>
      <PanelDivider side="activity" workspace={panels} />
      <aside id="workspace-activity" class={`activity ${panels.drawerOpen('activity')?'open':''}`} aria-label="Live activity"><div class="pane-title">[ LIVE ACTIVITY ]<button class="drawer-close" onClick={()=>panels.closeDrawer('activity')}>Close</button></div><Activity events={events} sid={current?.id || ''} onError={setError} hostAssessment={current?.host_assessment}/></aside>
      <PanelEdge side="sessions" workspace={panels} />
      <PanelEdge side="activity" workspace={panels} />
    </div>
    {dialog==='scope'&&current&&<ScopeDialog sid={current.id} scope={current.scope} close={()=>setDialog('')} saved={setCurrent} error={setError}/>}
    {dialog==='settings'&&prefs&&<SettingsDialog release={release} prefs={prefs} models={models} selectedModel={current?.model} close={()=>setDialog('')} save={saveSettings} saving={savingSettings} localError={settingsError} refresh={refreshModels}/>}
  </main>;
}
