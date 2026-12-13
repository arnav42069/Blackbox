import { useLayoutEffect, useRef, useState } from 'preact/hooks';

export function useClipboard(revision: string | number, success: string) {
  const [notice,setNotice]=useState('');
  const latestCopy = useRef(0);
  useLayoutEffect(() => {
    setNotice('');
    return () => { latestCopy.current++; };
  }, [revision]);
  async function copy(text:string){
    if (!text.trim()) return;
    const attempt = ++latestCopy.current;
    setNotice('');
    try {
      await navigator.clipboard.writeText(text);
      if (attempt === latestCopy.current) setNotice(success);
    } catch {
      if (attempt === latestCopy.current) setNotice('Copy failed');
    }
  }
  return { copy, notice };
}
