const tokenKey = 'blackbox_token';
let token = sessionStorage.getItem(tokenKey) || '';
export const pairingExpiredEvent = 'blackbox-pairing-expired';
export const pairingExpiredMessage = 'Pairing expired. Open the current one-use pairing link.';

function expirePairing(requestToken: string) {
  if (!requestToken || token !== requestToken) return;
  token = '';
  sessionStorage.removeItem(tokenKey);
  window.dispatchEvent(new Event(pairingExpiredEvent));
}
export const origin = location.origin;
export function paired() { return !!token; }
export async function pair(value: string) {
  const result = await api('/pair', {method:'POST',body:JSON.stringify({token:value})});
  token = result.token;
  sessionStorage.setItem(tokenKey, token);
}
// A browser network error carries no HTTP status. In particular, Safari's
// "Load failed" cannot distinguish a sleeping SSH tunnel from an unavailable host.
const forwardingHelp = 'Check the Termius SSH connection and local port forward, then reconnect.';
function routeLabel(path: string) {
  return '/api' + path.split('?')[0].replace(/(\/sessions\/)[^/]+/, '$1:session').replace(/(\/attachments\/)[^/]+/, '$1:file');
}
const uncertainDelivery = 'Delivery is uncertain. Check the saved session before repeating the action.';
function deliveryWarning(method: string) {
  return ['GET', 'HEAD'].includes(method) ? '' : ' ' + uncertainDelivery;
}
export class SessionChangedError extends Error {}

export class ApiConnectionError extends Error {
  constructor(path: string, method: string, responseStarted = false) {
    const action = responseStarted ? 'lost the response from' : 'could not reach';
    super(`BlackBox ${action} ${method} ${routeLabel(path)}. ${forwardingHelp}${deliveryWarning(method)}`);
  }
  toString() { return this.message; }
}
async function request(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('X-BlackBox-Origin', origin);
  const requestToken = token;
  if (requestToken && path !== '/pair') headers.set('Authorization', `Bearer ${requestToken}`);
  if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
  const method = (init.method || 'GET').toUpperCase();
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {...init,headers});
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new ApiConnectionError(path, method);
  }
  if (res.status === 401 && path !== '/pair' && requestToken) {
    expirePairing(requestToken);
    throw new Error(pairingExpiredMessage);
  }
  return {res, method};
}
export async function api(path: string, init: RequestInit = {}) {
  const {res, method} = await request(path, init);
  let body;
  try {
    body = await res.json();
  } catch (error) {
    if (init.signal?.aborted) throw error;
    if (error instanceof SyntaxError) {
      const warning = res.ok ? deliveryWarning(method) : '';
      throw new Error(`Unexpected response from ${method} ${routeLabel(path)} (HTTP ${res.status}). Check the forwarded port.${warning}`);
    }
    throw new ApiConnectionError(path, method, true);
  }
  if (!res.ok) {
    const message = [body?.error?.message, body?.detail].find(
      value => typeof value === 'string' && value.trim().length > 0
    );
    if (res.status === 409 && body?.error?.code === 'SESSION_CHANGED') {
      throw new SessionChangedError(message ?? 'Session changed. Review it before sending again.');
    }
    throw new Error(message ?? `HTTP ${res.status}`);
  }
  return body;
}

export async function readWorkspace(path: string, controller = new AbortController()) {
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  try {
    return await api(path, {signal: controller.signal});
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Workspace read timed out. Please try again.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

// Keep the downloaded file limited to the fields in the local export contract.
function validExportMessage(message: any) {
  return typeof message?.role === 'string' && typeof message.content === 'string' &&
    Number.isFinite(message.created_at) && Array.isArray(message.attachment_ids) &&
    message.attachment_ids.every((id: unknown) => typeof id === 'string' && id.trim().length > 0) &&
    Object.keys(message).length === 4;
}

export async function readSessionExport(sid: string, signal: AbortSignal) {
  const data = await api(`/sessions/${sid}/export`, { signal });
  signal.throwIfAborted();
  if (typeof data?.title !== 'string' || typeof data.model !== 'string' ||
      !Array.isArray(data.messages) || !data.messages.every(validExportMessage) ||
      Object.keys(data).length !== 3) {
    throw new Error('Could not verify the session export. No file was created.');
  }
  return data;
}

export async function deleteSession(sid: string) {
  const path = `/sessions/${sid}`;
  const receipt = await api(path, { method: 'DELETE' });
  if (receipt?.ok !== true) {
    throw new Error(`Invalid receipt from DELETE ${routeLabel(path)}. ${uncertainDelivery}`);
  }
}
export async function createSession() {
  const session = await api('/sessions', { method: 'POST', body: '{}' });
  if (typeof session?.id !== 'string' || !session.id.trim()) {
    throw new Error(`Invalid receipt from POST /api/sessions. ${uncertainDelivery}`);
  }
  return session;
}
export function submitMessage(sid: string, form: FormData) {
  return submitRun(`/sessions/${sid}/messages`, form);
}
export function retryMessage(sid: string, model: string, messageID: string | null) {
  return submitRun(`/sessions/${sid}/retry`, JSON.stringify({expected_model:model, expected_message_id:messageID}));
}
async function submitRun(path: string, form: FormData | string) {
  const receipt = await api(path, { method: 'POST', body: form });
  if (typeof receipt?.run_id !== 'string' || !receipt.run_id.trim()) {
    throw new Error(`Invalid receipt from POST ${routeLabel(path)}. ${uncertainDelivery}`);
  }
}
export async function events(sid: string, after: number, onEvent: (event:any)=>void, signal: AbortSignal, onConnection: (message:string)=>void, onRecovered: (signal: AbortSignal)=>Promise<void>, refreshOnOpen = false) {
  let cursor = after;
  let frame=0;
  let queued:any[]=[];
  const flush=()=>{
    if(frame)cancelAnimationFrame(frame);
    frame=0;
    const batch=queued;queued=[];
    if(!signal.aborted)batch.forEach(onEvent);
  };
  const deliver=(event:any)=>{
    if(event.type==='answer_delta'){
      queued.push(event);
      if(!frame)frame=requestAnimationFrame(flush);
    }else{flush();onEvent(event);}
  };
  const retryDelays = [750, 1500, 3000];
  const idleTimeout = 15000; // Backend sends a heartbeat every 250ms.
  let failures = 0;
  let needsSnapshot = refreshOnOpen;
  while (!signal.aborted) {
    const attempt = new AbortController();
    const abort = () => attempt.abort();
    signal.addEventListener('abort', abort, {once:true});
    window.addEventListener('offline', abort, {once:true});
    let lastData = Date.now();
    let opened = 0;
    let timedOut = false;
    const watchdog = window.setInterval(() => {
      if (Date.now() - lastData >= idleTimeout) { timedOut = true; abort(); }
    }, 3000);
    let reader:ReadableStreamDefaultReader<Uint8Array>|undefined;
    let cause = 'The stream closed.';
    let retryable = true;
    try {
      const requestToken = token;
      const res = await fetch(`/api/sessions/${sid}/events?after=${cursor}`, {headers:{Authorization:`Bearer ${requestToken}`,'X-BlackBox-Origin':origin},signal:attempt.signal});
      if (res.status === 401) {
        expirePairing(requestToken);
        return;
      }
      if (!res.ok) {
        retryable = res.status >= 500 || [408,429].includes(res.status);
        throw new Error(`The event endpoint returned HTTP ${res.status}.`);
      }
      if (!res.body || !res.headers.get('content-type')?.includes('text/event-stream')) {
        retryable = false;
        throw new Error('The forwarded address did not return a BlackBox event stream.');
      }
      if (needsSnapshot) await onRecovered(attempt.signal);
      opened = lastData = Date.now();
      onConnection('');
      reader = res.body!.getReader(); const decoder = new TextDecoder(); let pending='';
      while (!signal.aborted) {
        const {done,value} = await reader.read(); if(done)break;
        lastData = Date.now();
        pending += decoder.decode(value,{stream:true});
        pending=pending.replace(/\r\n/g,'\n');
        let end;
        while ((end=pending.indexOf('\n\n'))>=0) {
          const frame = pending.slice(0,end); pending=pending.slice(end+2);
          const data=frame.split('\n').find(l=>l.startsWith('data: '));
          if (!data) continue;
          const event=JSON.parse(data.slice(6));
          if (event.event_id<=cursor) continue;
          if (event.type==='resync_required') await onRecovered(attempt.signal);
          else deliver(event);
          cursor=event.event_id;
        }
      }
    } catch (error) {
      cause = timedOut ? 'No heartbeat arrived within 15 seconds.'
        : error instanceof TypeError || attempt.signal.aborted || error instanceof ApiConnectionError
          ? 'The browser lost contact with BlackBox.' : error instanceof Error ? error.message : 'The stream was interrupted.';
    } finally {
      clearInterval(watchdog);
      signal.removeEventListener('abort', abort);
      window.removeEventListener('offline', abort);
      attempt.abort();
      flush();
      if (reader) {
        await reader.cancel().catch(() => {});
        reader.releaseLock();
      }
    }
    if (signal.aborted) return;
    needsSnapshot = true;
    // Repeated immediate EOFs must also exhaust the budget. A stable stream
    // starts a fresh budget for an unrelated later outage.
    if (opened && lastData - opened >= idleTimeout) failures = 0;
    if (!retryable || failures === retryDelays.length) {
      onConnection(`Live updates disconnected. ${cause} Automatic retries stopped. ${forwardingHelp}`);
      return;
    }
    onConnection(`Live updates disconnected. ${cause} Reconnecting (${failures + 1}/${retryDelays.length})…`);
    const delay = retryDelays[failures++];
    await new Promise<void>(resolve => {
      function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
      const timer = window.setTimeout(done, delay);
      signal.addEventListener('abort', done, {once:true});
    });
  }
}
export async function attachment(sid: string, id: string, signal: AbortSignal): Promise<string> {
  const path = `/sessions/${sid}/attachments/${id}`;
  const {res, method} = await request(path, { signal });
  if (!res.ok) throw new Error('Attachment unavailable');
  let body: Blob;
  try {
    body = await res.blob();
  } catch (error) {
    if (signal.aborted) throw error;
    throw new ApiConnectionError(path, method, true);
  }
  signal.throwIfAborted();
  return URL.createObjectURL(body);
}
