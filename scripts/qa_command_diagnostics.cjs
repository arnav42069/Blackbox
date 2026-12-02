const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(path.join(process.cwd(), 'frontend/node_modules/playwright'));
const {expect} = require(path.join(process.cwd(), 'frontend/node_modules/@playwright/test'));
const instance = process.argv[2];
const pair = fs.readFileSync(path.join(instance, 'server.log'), 'utf8').match(/http:\/\/127\.0\.0\.1:\d+\/#pair=\S+/)?.[0];
if (!pair) throw new Error('No pairing link in the private test instance log');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.BLACKBOX_CHROMIUM || '/usr/bin/chromium'});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:960}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pair);
    await expect(page.getByLabel('Model', {exact:true})).toHaveValue('qwen3.5:4b');
    const toggle=page.getByRole('button',{name:'Command diagnostics',exact:true});
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await toggle.click();
    const panel=page.getByRole('region',{name:'Command diagnostics'});
    const prompt=panel.getByLabel('Diagnostic request');
    const propose=panel.getByRole('button',{name:'Propose commands'});
    await panel.evaluate(element => {
      window.diagnosticLiveOutput = [];
      const observer = new MutationObserver(() => {
        if (!element.querySelector('[role="status"]')?.textContent?.includes('Run running')) return;
        for (const output of element.querySelectorAll('pre[aria-label="stdout"], pre[aria-label="stderr"]')) {
          const value = output.textContent;
          if (!window.diagnosticLiveOutput.includes(value)) window.diagnosticLiveOutput.push(value);
        }
      });
      observer.observe(element, { childList: true, characterData: true, subtree: true });
    });
    let sid;
    async function diagnostics() {
      return page.evaluate(async sid => {
        const headers={Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'),'X-BlackBox-Origin':location.origin};
        return (await fetch('/api/sessions/'+sid+'/diagnostics',{headers})).json();
      }, sid);
    }
    sid=await page.evaluate(async () => {
      const headers={Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'),'X-BlackBox-Origin':location.origin};
      return (await (await fetch('/api/sessions',{headers})).json())[0].id;
    });
    await page.evaluate(async sid => {
      const headers={Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'),'X-BlackBox-Origin':location.origin};
      const response=await fetch('/api/sessions/'+sid+'/events?after=0',{headers});
      if(!response.ok) throw new Error('Unable to read event stream');
      window.diagnosticJournal=[];
      const reader=response.body.getReader(), decoder=new TextDecoder();
      void (async () => {
        let buffer='';
        for (;;) {
          const {done,value}=await reader.read();
          if(done) return;
          buffer += decoder.decode(value,{stream:true});
          let next;
          while((next=buffer.indexOf('\n\n'))>=0) {
            const match=buffer.slice(0,next).split('\n').find(line=>line.startsWith('data: '));
            buffer=buffer.slice(next+2);
            if(!match) continue;
            const item=JSON.parse(match.slice(6));
            if(item.type?.startsWith('diagnostic_')) window.diagnosticJournal.push(item);
          }
        }
      })();
    },sid);
    async function run(request, expected, outcome) {
      await prompt.fill(request);
      await propose.click();
      const approve=panel.getByRole('button',{name:'Approve and run diagnostics'});
      await expect.poll(async () => {
        const error = await panel.getByRole('alert').textContent({timeout:200}).catch(() => null);
        return error || ((await approve.isVisible()) ? 'ready' : 'waiting');
      }, {timeout:90000, intervals:[400,800]}).toBe('ready');
      await expect(approve).toBeVisible();
      const plan=await diagnostics();
      if(JSON.stringify(plan.commands.map(c=>c.command))!==JSON.stringify(expected))
        throw new Error('Model proposed incorrect sequence: '+JSON.stringify(plan.commands));
      if(plan.results.length!==0) throw new Error('Commands were dispatched before approval');
      await approve.click();
      await expect(panel.getByRole('status')).toContainText('Run '+outcome,{timeout:105000});
      const result=await diagnostics();
      if(result.results.length!==expected.length || result.review?.verified!==true)
        throw new Error('Incorrect result count or model review: '+JSON.stringify(result));
      const events=await page.evaluate(runID=>window.diagnosticJournal.filter(e=>e.diagnostic_id===runID),result.id);
      for(const item of result.results) {
        const begin=events.find(e=>e.type==='diagnostic_started'&&e.index===item.index);
        const finish=events.find(e=>e.type==='diagnostic_result'&&e.index===item.index);
        if(!begin || !finish || begin.event_id>=finish.event_id) throw new Error('Missing ordered process events');
        for(const stream of ['stdout','stderr']) {
          const chunks=events.filter(e=>e.type==='diagnostic_output'&&e.index===item.index&&e.stream===stream);
          if(chunks.some(e=>e.event_id<=begin.event_id||e.event_id>=finish.event_id)) throw new Error('Misordered output stream');
          if(chunks.map(e=>e.chunk).join('')!==item[stream]) throw new Error('Stream and retained result differ for '+stream);
        }
      }
      return {result, streamEvents:events.length};
    }
    const success=await run('Run exactly these four commands in this order: pwd, whoami, echo BLACKBOX_STREAM_CHECK, ls. Propose all four tool calls together.', ['pwd','whoami','echo','ls'],'completed');
    const [pwd, who, echo, ls]=success.result.results;
    if(!/\/blackbox-command-[^/\n]+\n?$/.test(pwd.stdout) || !who.stdout.trim() ||
      echo.stdout.trim()!=='BLACKBOX_STREAM_CHECK' || ls.stdout.trim()!=='sample.txt' ||
      success.result.results.some(item=>item.exit_code!==0||item.stderr))
      throw new Error('Unexpected real command output or exit code');
    await expect(panel.locator('.diagnostic-command').nth(2).getByLabel('stdout',{exact:true})).toHaveText('BLACKBOX_STREAM_CHECK');
    await expect(panel.locator('.diagnostic-command').nth(3)).toContainText('Exit code 0');
    const liveOutput = await page.evaluate(() => window.diagnosticLiveOutput);
    if(!liveOutput.some(value=>value.includes('BLACKBOX_STREAM_CHECK'))) throw new Error('The visible UI did not show stdout while running');
    console.log(JSON.stringify({success, stdoutDisplayedBeforeTerminal:true}));
    const failure=await run('Run exactly the missing-file failure test, then the timeout test, then echo RECOVERED_AFTER_TIMEOUT. Propose all three tools together.', ['fail','timeout','echo'],'partial');
    const [missing, timeout, recovered]=failure.result.results;
    if(missing.status!=='failed'||missing.exit_code===0||!/missing/i.test(missing.stderr)||
      timeout.status!=='timed_out'||timeout.exit_code===0||recovered.stdout.trim()!=='RECOVERED_AFTER_TIMEOUT')
      throw new Error('Failure, timeout, or continuation was not handled correctly');
    await expect(panel.locator('.diagnostic-command').first().getByLabel('stderr',{exact:true})).toContainText('missing');
    await expect(panel.locator('.diagnostic-command').nth(1)).toContainText('timed out');
    await page.reload();
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await toggle.click();
    await expect(panel.getByRole('status')).toContainText('Run partial');
    await expect(panel.locator('.diagnostic-command').nth(2)).toContainText('RECOVERED_AFTER_TIMEOUT');
    if(errors.length) throw new Error('Unexpected browser errors: '+JSON.stringify(errors));
    console.log(JSON.stringify({failure,persistedAfterReload:true,browserErrors:errors.length}));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
