import { isDismissKey } from './keyboard';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export function useDisclosure() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (!isDismissKey(event)) return;
      event.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return { open, setOpen, root, trigger };
}

export function useComposerHeight(text: string, authenticated: boolean) {
  const input = useRef<HTMLTextAreaElement>(null);
  function fit() {
    const element = input.current;
    if (!element) return;
    element.style.height = '0px';
    element.style.height = element.scrollHeight + 'px';
  }
  useLayoutEffect(fit, [text, authenticated]);
  useEffect(() => {
    const element = input.current;
    if (!element) return;
    let width = element.clientWidth;
    const observer = new ResizeObserver(() => {
      if (width === element.clientWidth) return;
      width = element.clientWidth;
      fit();
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [authenticated]);
  return input;
}

// Mobile Safari shrinks the visual viewport when the keyboard is shown.
// Anchor the workspace to that viewport without interfering with pinch zoom.
export function useKeyboardViewport(authenticated: boolean) {
  const workbench = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    const element = workbench.current;
    if (!viewport || !element) return;
    function sync() {
      if (!viewport || !element) return;
      if (viewport.scale !== 1) {
        element.style.removeProperty('--visible-height');
        element.style.removeProperty('--visible-top');
        return;
      }
      element.style.setProperty('--visible-height', viewport.height + 'px');
      element.style.setProperty('--visible-top', viewport.offsetTop + 'px');
    }
    sync();
    viewport.addEventListener('resize', sync);
    viewport.addEventListener('scroll', sync);
    return () => {
      viewport.removeEventListener('resize', sync);
      viewport.removeEventListener('scroll', sync);
    };
  }, [authenticated]);
  return workbench;
}

// Keep the reading fraction across reflow. A resize can clamp scrollTop before
// the observer runs, so only record scroll events for the last measured size.
export function useTranscriptPosition(sid: string | undefined, authenticated: boolean) {
  const transcript = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = transcript.current;
    if (!authenticated || !sid || !el) return;
    let width = el.clientWidth;
    let height = el.clientHeight;
    let fraction = 1;
    const remember = () => {
      if (width !== el.clientWidth || height !== el.clientHeight) return;
      const range = el.scrollHeight - height;
      if (range > 0) fraction = range - el.scrollTop <= 1 ? 1 : Math.max(0, el.scrollTop / range);
    };
    remember();
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth || !el.clientHeight) return;
      const reflow = width !== el.clientWidth;
      width = el.clientWidth;
      height = el.clientHeight;
      // A keyboard or multiline draft can shrink the pane without reflowing
      // text. Only keep the bottom pinned if the user was already there.
      if (reflow || fraction === 1) el.scrollTop = fraction * (el.scrollHeight - height);
      else remember();
    });
    observer.observe(el);
    el.addEventListener('scroll', remember);
    return () => {
      observer.disconnect();
      el.removeEventListener('scroll', remember);
    };
  }, [sid, authenticated]);
  return transcript;
}
