import { useRef, useState } from 'preact/hooks';
import { api } from '../api';

type Props = {
  sid?: string;
  enabled?: boolean;
  onChange: (sid: string, enabled: boolean) => void;
  onError: (message: string) => void;
};

export function DiagnosticConsent({sid, enabled, onChange, onError}: Props) {
  const [saving, setSaving] = useState(false);
  const inFlight = useRef(false);
  const label = enabled ? 'Automatic local diagnostic approval enabled' : 'Automatic local diagnostic approval disabled';

  async function toggle() {
    if (!sid || typeof enabled !== 'boolean' || inFlight.current) return;
    if (!enabled && !window.confirm('Enable YOLO Mode for this session? BlackBox will automatically approve fixed, read-only host diagnostics until you turn it off.')) return;
    const path = `/sessions/${sid}/yolo`;
    inFlight.current = true;
    setSaving(true);
    try {
      const state = await api(path, {method:'PUT', body:JSON.stringify({enabled:!enabled})});
      onChange(sid, state.enabled);
    } catch (error) {
      onError(String(error));
      // A lost response can follow a committed change. Read back without replaying it.
      try { onChange(sid, (await api(path)).enabled); } catch { /* Reconnect restores the session snapshot. */ }
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return <button type="button" class="icon-button diagnostic-consent" aria-label="YOLO Mode"
    aria-pressed={enabled === true} title={`YOLO Mode · ${label}`} disabled={!sid || typeof enabled !== 'boolean' || saving}
    onClick={toggle}>
    <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <path d="M8 17H6a2 2 0 0 1-2-2v-4a8 8 0 1 1 16 0v4a2 2 0 0 1-2 2h-2v3H8z"/>
      <circle cx="8.5" cy="11" r="1.5"/><circle cx="15.5" cy="11" r="1.5"/>
      <path d="m11 15 1-2 1 2m-2.5 3v2m3-2v2"/>
    </svg>
  </button>;
}
