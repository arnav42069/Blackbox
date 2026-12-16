import type { JSX } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api, pairingExpiredEvent } from './api';

type Side = 'sessions' | 'activity';
type Panel = { width: number; collapsed: boolean };
type Layout = Record<Side, Panel>;
type Widths = Record<Side, number>;

const sides: Side[] = ['sessions', 'activity'];
const limits = {
  sessions: { min: 150, max: 500, dockAt: 720, label: 'Sessions' },
  activity: { min: 200, max: 550, dockAt: 1100, label: 'Live Activity' },
};
const defaults: Layout = {
  sessions: { width: 224, collapsed: false },
  activity: { width: 340, collapsed: false },
};
const defaultCollapseThreshold = 64;
const collapseHysteresis = 16;
const chatMinimum = 360;
const dividerSize = 6;
const storageKey = 'blackbox.workspace-layout.v1';

function readLayout(value: unknown): Layout | null {
  if (!value || typeof value !== 'object') return null;
  const incoming = value as Partial<Layout>;
  const { sessions, activity } = incoming;
  if (!sessions || !activity) return null;
  for (const side of sides) {
    const panel = incoming[side]!;
    if (!Number.isInteger(panel.width) || typeof panel.collapsed !== 'boolean'
        || panel.width < limits[side].min || panel.width > limits[side].max) return null;
  }
  const panel = ({width, collapsed}: Panel) => ({width, collapsed});
  return { sessions: panel(sessions), activity: panel(activity) };
}

function readLocal() {
  try { return readLayout(JSON.parse(localStorage.getItem(storageKey) || 'null')); }
  catch { return null; }
}

function saveLocal(layout: Layout) {
  try { localStorage.setItem(storageKey, JSON.stringify(layout)); return true; }
  catch { return false; }
}

function docked(side: Side, viewport: number) {
  return viewport >= limits[side].dockAt;
}

function otherSide(side: Side): Side {
  return side === 'sessions' ? 'activity' : 'sessions';
}

function fit(layout: Layout, viewport: number): Widths {
  const widths = { sessions: 0, activity: 0 };
  const expanded = sides.filter(side => docked(side, viewport) && !layout[side].collapsed);
  const available = viewport - chatMinimum - expanded.length * dividerSize;
  const minimum = expanded.reduce((sum, side) => sum + limits[side].min, 0);
  const extra = expanded.reduce((sum, side) => sum + layout[side].width - limits[side].min, 0);
  const scale = extra ? Math.min(1, Math.max(0, (available - minimum) / extra)) : 0;
  for (const side of expanded) {
    widths[side] = limits[side].min + Math.floor((layout[side].width - limits[side].min) * scale);
  }
  return widths;
}

function paint(panes: HTMLElement, widths: Widths) {
  for (const side of sides) {
    panes.style.setProperty(`--${side}-width`, `${widths[side]}px`);
    panes.style.setProperty(`--${side}-divider`, widths[side] ? `${dividerSize}px` : '0px');
    panes.dataset[side] = widths[side] ? 'expanded' : 'collapsed';
  }
}

function collapseThreshold(panes: HTMLElement | null) {
  const value = panes && parseFloat(getComputedStyle(panes).getPropertyValue('--panel-collapse-threshold'));
  return value && Number.isFinite(value) ? Math.max(32, Math.min(112, value)) : defaultCollapseThreshold;
}

export function useWorkspacePanels(authenticated: boolean) {
  const [layout, setLayout] = useState(() => readLocal() ?? defaults);
  const [viewport, setViewport] = useState(() => document.documentElement.clientWidth);
  const [drawer, setDrawer] = useState<Side | null>(null);
  const layoutRef = useRef(layout);
  const pairing = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const pendingLayout = useRef<{value: Layout; local: boolean} | null>(null);
  const reading = useRef<AbortController | null>(null);
  const [canRetryRead, setCanRetryRead] = useState(false);
  const [canRetryLayout, setCanRetryLayout] = useState(false);
  const [layoutWarning, setLayoutWarning] = useState('');
  const revisions = useRef(0);
  const panes = useRef<HTMLDivElement>(null);
  const widths = fit(layout, viewport);
  const lastPanelFocus = useRef<HTMLElement | null>(null);
  const resizingTrigger = useRef<HTMLButtonElement | null>(null);
  const opener = useRef<{ side: Side; trigger?: HTMLElement } | null>(null);

  function focusTrigger(side: Side, preferred?: HTMLElement) {
    // Edge and review buttons unmount while expanded. Prefer the same control
    // when it returns, then fall back to a visible toggle for this panel.
    const triggers = panes.current?.closest('.workbench')?.querySelectorAll<HTMLButtonElement>(
      `button[aria-controls="workspace-${side}"]`,
    );
    const visible = Array.from(triggers ?? []).filter(button => button.getClientRects().length);
    const target = visible.find(button => button === preferred ||
      (button.id && button.id === preferred?.id)) ?? visible.find(button => button.matches('.panel-toggle, .panel-edge-open')) ?? visible[0];
    target?.focus({ preventScroll: true });
  }

  // Escape must be available before the next effect moves focus into the drawer.
  useLayoutEffect(() => {
    if (!drawer) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[role="dialog"]')) {
        setDrawer(null);
      }
    }
    window.addEventListener('keydown', dismiss);
    return () => window.removeEventListener('keydown', dismiss);
  }, [drawer]);

  useLayoutEffect(() => {
    // Automatic approval reveals must leave the user's current focus alone.
    const source = opener.current;
    if (!source) return;
    const panel = panes.current?.querySelector<HTMLElement>(`#workspace-${source.side}`);
    if (drawer === source.side) {
      panel?.querySelector<HTMLButtonElement>('.drawer-close')?.focus({ preventScroll: true });
      return;
    }
    opener.current = null;
    if (document.activeElement !== document.body && !panel?.contains(document.activeElement)) return;
    // Automatic Activity can replace Sessions while its Close button has focus.
    if (drawer && !panel?.contains(lastPanelFocus.current)) return;

    // Docking closes drawer mode without necessarily hiding its content.
    const active = document.activeElement;
    if (active && panel?.contains(active) && active.getClientRects().length) return;
    // The new media query can hide the drawer before paint restores docked widths.
    const previous = lastPanelFocus.current;
    if (active === document.body && docked(source.side, viewport) && previous &&
        panel?.contains(previous) && previous.getClientRects().length) {
      previous.focus({ preventScroll: true });
      if (document.activeElement === previous) return;
    }
    focusTrigger(source.side, source.trigger ?? document.getElementById('review-approval') ?? undefined);
  }, [drawer]);

  useEffect(() => {
    function remember(event: FocusEvent) {
      const target = event.target;
      lastPanelFocus.current = target instanceof HTMLElement && panes.current?.closest('.workbench')?.contains(target)
        && target.closest('#workspace-sessions, #workspace-activity, .panel-toggle, .panel-edge-open, .panel-grip') ? target : null;
      // Automatic Activity has no opener. Restore focus only after the user
      // enters it, including when docking hides the focused Close button.
      if (!opener.current && lastPanelFocus.current?.closest('#workspace-activity.open')) {
        opener.current = { side: 'activity' };
      }
    }
    function forget() {
      // A responsive display:none may blur the row before resize runs.
      if (lastPanelFocus.current?.getClientRects().length) lastPanelFocus.current = null;
    }
    document.addEventListener('focusin', remember);
    document.addEventListener('focusout', forget);
    return () => {
      document.removeEventListener('focusin', remember);
      document.removeEventListener('focusout', forget);
    };
  }, []);
  useLayoutEffect(() => {
    if (panes.current?.dataset.resizing !== 'true' && panes.current) paint(panes.current, widths);
  }, [layout, viewport, authenticated]);
  // Check visibility after applying the saved widths and collapsed state.
  useLayoutEffect(() => {
    const trigger = resizingTrigger.current;
    resizingTrigger.current = null;
    if (drawer || document.querySelector('[role="dialog"]')) return;
    const focused = trigger ?? lastPanelFocus.current;
    if (!focused || focused.getClientRects().length) return;
    if (document.activeElement !== document.body && document.activeElement !== focused) return;
    const side = sides.find(side => focused.getAttribute('aria-controls') === `workspace-${side}`
      || (focused.isConnected && !widths[side]
        && focused.closest(`#workspace-${side}`)));
    if (side) focusTrigger(side);
  }, [viewport, layout]);

  useEffect(() => {
    const resize = () => {
      // Panel edges and the pending review button can unmount during the next render.
      const active = document.activeElement;
      resizingTrigger.current = active instanceof HTMLButtonElement && active.matches('.panel-edge-open, #review-approval') ? active : null;
      setViewport(document.documentElement.clientWidth);
    };
    const media = sides.map(side => matchMedia('(min-width:' + limits[side].dockAt + 'px)'));
    media.forEach(query => query.addEventListener('change', resize));
    resize();
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      media.forEach(query => query.removeEventListener('change', resize));
    };
  }, []);
  useEffect(() => {
    if (drawer && docked(drawer, viewport)) setDrawer(null);
  }, [drawer, viewport]);

  useLayoutEffect(() => {
    if (!authenticated) return;
    pairing.current = new AbortController();
    function expire() {
      opener.current = null;
      lastPanelFocus.current = null;
      resizingTrigger.current = null;
      setDrawer(null);
      setLayoutWarning('');
      setCanRetryRead(false);
      setCanRetryLayout(false);
      pairing.current?.abort();
      pairing.current = null;
      reading.current = null;
      saving.current = false;
      pendingLayout.current = null;
      revisions.current++;
    }
    window.addEventListener(pairingExpiredEvent, expire);
    return () => {
      window.removeEventListener(pairingExpiredEvent, expire);
      if (pairing.current) expire();
    };
  }, [authenticated]);

  async function saveRemote(value: Layout, local: boolean, retry = false) {
    if (!pairing.current) return;
    if (!retry) {
      setCanRetryRead(false);
      setCanRetryLayout(false);
      if (!saving.current) setLayoutWarning('');
    }
    // Every update includes both panels, so only the latest waiting snapshot matters.
    pendingLayout.current = {value, local};
    if (saving.current) return;
    saving.current = true;
    const {signal} = pairing.current;
    while (pendingLayout.current) {
      const next = pendingLayout.current;
      let warning = '';
      pendingLayout.current = null;
      // A slow PUT may still commit. Keep later snapshots behind it.
      const delayed = window.setTimeout(() => {
        if (!signal.aborted) setLayoutWarning('Layout save is taking longer than expected. Changes may be lost on reload.');
      }, 15000);
      try {
        const saved = readLayout(await api('/workspace-layout', {
          method: 'PUT', body: JSON.stringify(next.value), keepalive: true, signal,
        }));
        if (!saved || sides.some(side => saved[side].width !== next.value[side].width
          || saved[side].collapsed !== next.value[side].collapsed)) {
          throw new Error('Layout confirmation did not match');
        }
      } catch {
        warning = next.local
          ? 'Layout saved in this browser. Server save unconfirmed. Reloading may restore an older layout.'
          : 'Could not confirm the layout was saved. Changes may be lost on reload.';
      } finally {
        window.clearTimeout(delayed);
      }
      // Expiry detached this writer. A new pairing may already own the queue.
      if (signal.aborted) return;
      if (!pendingLayout.current) {
        setLayoutWarning(warning);
        setCanRetryLayout(!!warning);
      }
    }
    saving.current = false;
  }
  async function loadLayout(manual: boolean) {
    if (!pairing.current || reading.current || saving.current) return;
    const {signal} = pairing.current;
    const revision = revisions.current;
    const stale = () => signal.aborted || revision !== revisions.current;
    const read = new AbortController();
    reading.current = read;
    const cancelRead = () => read.abort();
    signal.addEventListener('abort', cancelRead, {once: true});
    const timeout = window.setTimeout(cancelRead, 15000);
    try {
      const value = await api('/workspace-layout', {signal: read.signal});
      if (stale()) return;
      const saved = readLayout(value);
      if (saved) {
        layoutRef.current = saved;
        setLayout(saved);
        saveLocal(saved);
      } else if (value === null) {
        // Only startup can migrate browser preferences into an empty workspace.
        const local = !manual && readLocal();
        if (local) saveRemote(local, true);
      } else {
        throw new Error('Invalid layout');
      }
      setCanRetryRead(false);
      setLayoutWarning('');
    } catch {
      if (!stale()) {
        setLayoutWarning('Could not load the saved layout. Using the current panel settings.');
        setCanRetryRead(true);
      }
    } finally {
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', cancelRead);
      if (reading.current === read) reading.current = null;
    }
  }
  useEffect(() => {
    if (authenticated) void loadLayout(false);
  }, [authenticated]);

  function update(side: Side, panel: Panel) {
    if (!pairing.current) return;
    const current = layoutRef.current[side];
    if (current.width === panel.width && current.collapsed === panel.collapsed) return;
    const next = { ...layoutRef.current, [side]: panel };
    revisions.current++;
    layoutRef.current = next;
    setLayout(next);
    saveRemote(next, saveLocal(next));
  }

  function resize(side: Side, width: number, collapsed = width <= collapseThreshold(panes.current)) {
    const current = layoutRef.current[side];
    update(side, collapsed ? { ...current, collapsed: true } : {
      width: Math.min(limits[side].max, Math.max(limits[side].min, Math.round(width))),
      collapsed: false,
    });
  }

  function toggle(side: Side, trigger: HTMLElement) {
    if (!docked(side, viewport)) {
      if (drawer !== side) opener.current = { side, trigger };
      setDrawer(current => current === side ? null : side);
      return;
    }
    const panel = layoutRef.current[side];
    update(side, { ...panel, collapsed: !panel.collapsed });
  }

  return {
    layoutWarning, canRetryLayout, canRetryRead,
    retryRead: () => loadLayout(true),
    async retryLayout() {
      if (!canRetryLayout || saving.current || !pairing.current) return;
      const current = layoutRef.current;
      await saveRemote(current, saveLocal(current), true);
    },
    panes, viewport, widths, resize, toggle,
    fittedWidths: () => fit(layoutRef.current, viewport),
    expanded: (side: Side) => docked(side, viewport) ? !layout[side].collapsed : drawer === side,
    drawerOpen: (side: Side) => drawer === side && !docked(side, viewport),
    closeDrawer: (side: Side) => setDrawer(current => current === side ? null : current),
    revealApproval: () => {
      if (!docked('activity', document.documentElement.clientWidth)) setDrawer('activity');
    },
  };
}

type Workspace = ReturnType<typeof useWorkspacePanels>;

export function PanelEdge({ side, workspace }: { side: Side; workspace: Workspace }) {
  if (workspace.expanded(side)) return null;
  return <div class={`panel-edge panel-edge-${side}`}>
    <button id={`open-${side}-edge`} class="panel-edge-open" type="button"
      aria-label={`Open ${limits[side].label}`} aria-controls={`workspace-${side}`}
      onClick={event => workspace.toggle(side, event.currentTarget)}>
      <span aria-hidden="true">{side === 'sessions' ? '›' : '‹'}</span>
    </button>
  </div>;
}

export function PanelDivider({ side, workspace }: { side: Side; workspace: Workspace }) {
  const drag = useRef<{ listeners: AbortController; handle: HTMLDivElement; pointer: number; start: number; startWidth: number; widths: Widths;
    maximum: number; frame: number; pendingWidth: number; moved: boolean;
    threshold: number; collapsed: boolean }>();
  const width = workspace.widths[side];
  const other = workspace.widths[otherSide(side)];
  const direction = side === 'sessions' ? 1 : -1;
  const maximum = Math.min(limits[side].max,
    workspace.viewport - chatMinimum - other - (other ? 2 : 1) * dividerSize);

  function finishDrag(commit: boolean) {
    const state = drag.current;
    if (!state) return;
    drag.current = undefined;
    state.listeners.abort();
    cancelAnimationFrame(state.frame);
    const panes = workspace.panes.current;
    if (panes) {
      delete panes.dataset.resizing;
      if (commit && state.moved) workspace.resize(side, state.pendingWidth, state.collapsed);
      paint(panes, workspace.fittedWidths());
    }
    if (state.handle.hasPointerCapture(state.pointer)) state.handle.releasePointerCapture(state.pointer);
  }

  // A drag uses the panel geometry captured at pointer down.
  useLayoutEffect(() => finishDrag(false), [workspace.viewport, width, other]);
  useLayoutEffect(() => () => finishDrag(false), []);

  function start(event: JSX.TargetedPointerEvent<HTMLDivElement>) {
    const panes = workspace.panes.current;
    if (!panes || event.button !== 0 || panes.dataset.resizing === 'true') return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const listeners = new AbortController();
    window.addEventListener('blur', () => finishDrag(false), {signal: listeners.signal});
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) finishDrag(false);
    }, {signal: listeners.signal});
    window.addEventListener('keydown', key => {
      if (key.key !== 'Escape' || key.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      key.preventDefault();
      finishDrag(false);
    }, {signal: listeners.signal, capture: true});
    drag.current = { listeners, handle: event.currentTarget, pointer: event.pointerId, start: event.clientX, startWidth: width,
      widths: workspace.widths, maximum, frame: 0, pendingWidth: width, moved: false,
      threshold: collapseThreshold(panes), collapsed: width === 0 };
    panes.dataset.resizing = 'true';
  }

  function move(event: JSX.TargetedPointerEvent<HTMLDivElement>) {
    const state = drag.current;
    const panes = workspace.panes.current;
    if (!state || !panes || state.pointer !== event.pointerId) return;
    const delta = direction * (event.clientX - state.start);
    if (!state.moved && Math.abs(delta) < 3) return;
    state.moved = true;
    state.pendingWidth = Math.min(state.maximum, state.startWidth + delta);
    state.collapsed = state.collapsed
      ? state.pendingWidth < state.threshold + collapseHysteresis
      : state.pendingWidth <= state.threshold;
    if (state.frame) return;
    state.frame = requestAnimationFrame(() => {
      state.frame = 0;
      const width = state.collapsed ? 0 : state.pendingWidth;
      paint(panes, { ...state.widths, [side]: width });
    });
  }

  function end(event: JSX.TargetedPointerEvent<HTMLDivElement>, commit: boolean) {
    if (drag.current?.pointer === event.pointerId) finishDrag(commit);
  }

  function keyboard(event: JSX.TargetedKeyboardEvent<HTMLDivElement>) {
    if (event.isComposing || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(key)) return;
    event.preventDefault();
    if (key === 'Enter' || key === ' ') {
      if (!event.repeat) workspace.toggle(side, event.currentTarget);
    } else if (key === 'Home') workspace.resize(side, 0);
    else if (key === 'End') workspace.resize(side, maximum);
    else {
      const step = event.shiftKey ? 40 : 16;
      const amount = (key === 'ArrowRight' ? step : -step) * direction;
      if (!width && amount > 0) workspace.toggle(side, event.currentTarget);
      else if (width > 0) {
        const wanted = width + amount;
        workspace.resize(side, amount < 0 && wanted < limits[side].min ? 0 : Math.min(maximum, wanted));
      }
    }
  }

  return <div class={`panel-divider panel-divider-${side}`}>
    <span id={`resize-help-${side}`} hidden>
      Use Left and Right arrows to resize. Hold Shift for larger steps.
      Enter or Space toggles the panel. Home collapses it and End maximizes it.
    </span>
    <div aria-describedby={`resize-help-${side}`} class="panel-grip" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={`Resize ${limits[side].label}`} aria-controls={`workspace-${side}`}
      aria-valuemin={0} aria-valuenow={width} aria-valuemax={Math.max(0, maximum)}
      aria-valuetext={width ? `${width} pixels` : 'Collapsed'}
      title={`Resize ${limits[side].label}. Double-click to collapse or reopen. Press Escape to cancel a drag.`}
      onPointerDown={start} onPointerMove={move} onPointerUp={event => end(event, true)}
      onPointerCancel={event => end(event, false)} onLostPointerCapture={event => end(event, false)}
      onDblClick={event => workspace.toggle(side, event.currentTarget)} onKeyDown={keyboard} />
  </div>;
}
