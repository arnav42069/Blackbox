import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { marked, Renderer } from 'marked';
import DOMPurify from 'dompurify';
import { attachment } from '../api';

function Image({sid, id, position, total}: {sid: string, id: string, position: number, total: number}) {
  const suffix = total > 1 ? ` ${position} of ${total}` : '';
  const [result, setResult] = useState<{url: string, release: () => void} | {error: string} | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let objectURL = '';
    function release() {
      if (objectURL) URL.revokeObjectURL(objectURL);
      objectURL = '';
    }
    attachment(sid, id, controller.signal).then(url => {
      if (controller.signal.aborted) {
        URL.revokeObjectURL(url);
        return;
      }
      objectURL = url;
      setResult({url, release});
    }, error => {
      if (controller.signal.aborted) return;
      setResult({error: error instanceof Error && error.message ? error.message : 'Attachment unavailable.'});
    });
    return () => {
      controller.abort();
      release();
    };
  }, [sid, id, attempt]);

  if (!result) return <small>Loading attachment…</small>;
  if ('url' in result) return <img src={result.url} alt={`Attached screenshot${suffix}`} loading="lazy"
    onError={() => {
      result.release();
      setResult({error: 'This image could not be displayed.'});
    }}/>;

  function retry() {
    setResult(null);
    setAttempt(previous => previous + 1);
  }

  return <div>
    <p role="alert" class="error">{result.error}</p>
    <button type="button" onClick={retry}>Retry image{suffix}</button>
  </div>;
}

const escape=(text:string)=>text.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
function messageRenderer() {
  let position = 0;
  const renderer=new Renderer();
  renderer.code=({text,lang})=>{
    position++;
    // Highlight only escaped lexical tokens. No model HTML is trusted.
    const tokens=text.match(/(\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b(?:const|let|var|def|class|import|from|return|if|else|for|while|async|await|true|false|null|None|True|False|function|select|SELECT|WHERE|FROM)\b|\b\d+(?:\.\d+)?\b|[\s\S])/g)||[];
    const code=tokens.map(t=>{
      const kind=/^(?:\/\/|#)/.test(t)?'comment':/^["']/.test(t)?'string':/^\d/.test(t)?'number':t.length>1&&/^\w+$/.test(t)?'keyword':'';
      return kind?`<span class="syntax-${kind}">${escape(t)}</span>`:escape(t);
    }).join('');
    const copyButton = text.trim() ? `<button type="button" class="copy-code" aria-label="Copy code" aria-description="Code block ${position}">Copy code</button>` : '';
    return `<div class="code-block">${copyButton}<small>${escape(lang||'text')}</small><pre><code>${code}</code></pre></div>`;
  };
  return renderer;
}

function Markdown({content}:{content:string}) {
  const [notice,setNotice]=useState('');
  const latestCopy = useRef(0);
  useLayoutEffect(() => {
    setNotice('');
    return () => { latestCopy.current++; };
  }, [content]);
  const html = useMemo(() => {
    if (!content?.trim()) return null;
    return DOMPurify.sanitize(marked.parse(content,{async:false,renderer:messageRenderer()}) as string,{FORBID_TAGS:['img','style','iframe','form','input','video','audio'],FORBID_ATTR:['style']});
  }, [content]);
  if (html === null) return null;
  async function copy(text:string){
    if (!text.trim()) return;
    const attempt = ++latestCopy.current;
    setNotice('');
    try {
      await navigator.clipboard.writeText(text);
      if (attempt === latestCopy.current) setNotice('Copied');
    } catch {
      if (attempt === latestCopy.current) setNotice('Copy failed');
    }
  }
  return <><div class="markdown" onClick={e=>{
    const button=(e.target as HTMLElement).closest('.copy-code');
    if(button)copy(button.parentElement?.querySelector('code')?.textContent || '');
  }} dangerouslySetInnerHTML={{__html:html}}/>
    <button class="copy-message" onClick={()=>copy(content)}>Copy message</button><small role="status">{notice}</small></>;
}

function ToolSummaries({ids,events}:{ids:string[],events:any[]}) {
  const rows=events.filter(e=>e.type==='tool_finished'&&ids.includes(e.tool_id));
  return rows.length?<details class="conversation-tools"><summary>Tool executions ({rows.length})</summary>{rows.map(e=><p key={e.tool_id}><strong>{e.name}</strong> · {e.status} · {e.target || e.evidence?.[0]?.authorized_target || 'local'}<br/>{e.summary}<br/><small>Evidence {e.tool_id} · {new Date(e.ts*1000).toLocaleString()}</small></p>)}</details>:null;
}

export function Messages({messages,sid,events=[]}:{messages:any[],sid:string,events?:any[]}) {
  return <>{messages.filter(m=>m.role!=='tool' && m.metadata?.conversation_kind!=='tool_call' && (m.content || m.attachment_ids?.length)).map(m=>
    m.metadata?.conversation_kind==='progress' ? <details class="conversation-progress" key={m.id}><summary>Unverified model output · {m.metadata?.target&&`[${m.metadata.target}] `}{m.content.split('\n')[0].slice(0,160)}</summary><Markdown content={m.content}/><ToolSummaries ids={m.metadata.tool_ids || []} events={events}/></details> :
    <article key={m.id} class={`message ${m.role}`}>
      <div class="role">{m.role==='user'?'USER':m.metadata?.state==='streaming'?'BLACKBOX · DRAFT':'BLACKBOX'}<small>{new Date(m.created_at*1000).toLocaleTimeString()}</small></div>
      {m.metadata?.target&&<small>Target {m.metadata.target} · Run {m.metadata.run_id}</small>}
      <Markdown content={m.content}/>
      <ToolSummaries ids={m.metadata?.tool_ids || []} events={events}/>
      {m.metadata?.state==='streaming'&&<span class="stream-cursor" aria-label="Generating response">▍</span>}
      <div class="attachments" key={sid}>
        {(m.attachment_ids || []).map((id:string, index:number)=>
          <Image key={id} sid={sid} id={id} position={index+1} total={m.attachment_ids.length}/>)}
      </div>
    </article>)}</>;
}
