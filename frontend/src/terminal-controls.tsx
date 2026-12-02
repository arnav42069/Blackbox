import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';

export function useDisclosure() {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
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
