/* Disposable local response fixtures. Real Chromium, curl, and Ollama. */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(path.join(process.cwd(), 'frontend/node_modules/playwright'));
const {expect} = require(path.join(process.cwd(), 'frontend/node_modules/@playwright/test'));

function fixture(extraHeaders, status = 200) {
  const traffic = [];
  const handler = http.createServer((request, response) => {
    traffic.push({method:request.method, path:request.url, status});
    if (status === null) return;
    response.writeHead(status, {'content-type':'text/html', 'content-length':'0', ...extraHeaders});
    response.end();
  });
  return new Promise(resolve => handler.listen(0, '127.0.0.1', () => resolve({
    url:'http://127.0.0.1:'+handler.address().port+'/status', traffic,
    setStatus: next => { status = next; }, close: () => handler.close(),
  })));
}

async function verify(page, model) {
  const fixtures = [
    await fixture({'x-content-type-options':'nosniff'}),
    await fixture({'content-security-policy':"default-src 'self'; frame-ancestors 'none'",'x-content-type-options':'nosniff'}),
    await fixture({'content-security-policy':"default-src 'self'"}, 503),
    await fixture({'x-content-type-options':'nosniff'}),
  ];
  fixtures.push(await fixture({}));
  const [first,reference,recovery,outside,listenerOnly] = fixtures;
  const included = fixtures.slice(0,3);
  const authorized = [...included, listenerOnly];
  try {
    await page.getByRole('button',{name:'+ New session',exact:true}).click();
    const selected = page.getByLabel('Model',{exact:true});
    await selected.selectOption(model);
    await expect(selected).toHaveValue(model);
    await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
    await page.getByRole('button',{name:'Scope',exact:true}).click();
    const scope = page.getByRole('dialog',{name:'Authorize session scope'});
    await scope.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
    await scope.getByLabel('Allowed TCP ports').fill(authorized.map(item=>new URL(item.url).port).join(','));
    await scope.getByLabel('HTTP request budget').fill('1');
    await scope.getByLabel('I am authorized').check();
    await scope.getByRole('button',{name:'Save authorization'}).click();
    await expect(scope).toBeHidden();

    const toggle = page.getByRole('button',{name:'Defensive assessment',exact:true});
    const panel = page.getByRole('region',{name:'Defensive assessment'});
    if (!(await panel.isVisible())) {
      await page.getByRole('button', {name: 'Session tools', exact: true}).click();
      await toggle.click();
    }
    const objective = 'Review response header configuration on three known endpoints';
    await panel.getByLabel('Assessment objective').fill(objective);
    const urls = panel.getByLabel('Known endpoint URLs, one per line');
    await urls.fill([first.url,outside.url].join('\n'));
    await panel.getByRole('button',{name:'Create assessment plan'}).click();
    await expect(panel.getByRole('alert')).toContainText('exact host and port');
    await panel.getByRole('button',{name:'Start with local listener discovery'}).click();
    await panel.getByRole('button',{name:/Read local listeners on 127/}).click();
    await expect(panel.getByText(/Loopback TCP listeners/)).toBeVisible();
    const listenerReceipt = (await snapshot()).assessment.listener_receipt;
    if (!listenerReceipt.ok || listenerReceipt.ports.join(',') !== authorized.map(item=>Number(new URL(item.url).port)).sort((a,b)=>a-b).join(',')
        || fixtures.some(item=>item.traffic.length))
      throw new Error('Approved listener discovery disagrees with kernel fixture bindings.');
    const chosen = panel.getByLabel('Endpoint URLs on observed ports');
    await chosen.fill(outside.url);
    await panel.getByRole('button',{name:'Approve selected observations'}).click();
    await expect(panel.getByRole('alert')).toContainText('confirmed by this listener receipt');
    await chosen.fill(included.map(item=>item.url).join('\n'));
    await panel.getByRole('button',{name:'Approve selected observations'}).click();
    await expect(panel.getByText(/collecting · 0 of 3 responses recorded/)).toBeVisible();
    if (fixtures.some(item=>item.traffic.length)) throw new Error('HTTP traffic preceded individual approval.');
    const routeRow = panel.getByRole('listitem').filter({hasText:first.url+' · Pending evidence'}).first();
    await routeRow.getByRole('button',{name:'Check route',exact:true}).click();
    await expect(routeRow.getByRole('status')).toContainText('Kernel route available on lo');
    await panel.getByLabel('Check for a VPN route').check();
    await routeRow.getByRole('button',{name:'Check route',exact:true}).click();
    await expect(routeRow.getByRole('status')).toContainText('No VPN route selected');
    await panel.getByLabel('Check for a VPN route').uncheck();
    if (included.some(item=>item.traffic.length)) throw new Error('Route diagnosis dispatched HTTP.');
    const terminal = page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'});
    const input = page.getByLabel('Message',{exact:true});
    const run = page.getByRole('button',{name:'RUN',exact:true});
    await input.fill('Read the HTTP headers at '+outside.url+' with one HEAD request.');
    await run.click();
    await expect(terminal).toContainText('Blocked');
    if (outside.traffic.length) throw new Error('The unapproved endpoint received a request.');

    async function observe(item, count) {
      const prior = item.traffic.length;
      const row = panel.getByRole('listitem').filter({hasText:item.url+' · Pending evidence'}).first();
      await row.getByRole('button',{name:'Prepare HEAD observation'}).click();
      await expect(input).toHaveValue('Read the HTTP headers at '+item.url+' with one HEAD request.');
      await run.click();
      const approval = page.locator('.tool-card.approval').filter({hasText:'web.inspect'});
      await expect(approval).toContainText(item.url);
      await expect(approval).toContainText('"HEAD"');
      if (item.traffic.length!==prior) throw new Error('Request preceded the operator approval.');
      await approval.getByRole('button',{name:'Approve once'}).click();
      await expect(terminal).toContainText('Completed');
      await expect(panel.getByText(new RegExp(`collecting · ${count} of 3 responses recorded`))).toBeVisible();
    }

    async function snapshot() {
      return page.evaluate(async () => {
        const headers={Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'),'X-BlackBox-Origin':location.origin};
        const sessions=await (await fetch('/api/sessions',{headers})).json();
        const id=sessions[0].id;
        const base='/api/sessions/'+id;
        const value=await (await fetch(base+'/defensive-assessment',{headers})).json();
        const session=await (await fetch(base,{headers})).json();
        const toolIDs = new Set(session.events.filter(event=>event.name==='web.inspect').map(event=>event.tool_id));
        return {assessment:value.assessment, events:session.events.filter(event=>event.tool_id && toolIDs.has(event.tool_id)), journal:session.events};
      });
    }

    await observe(first,1);
    await panel.getByRole('button',{name:'Review evidence and suggest next'}).click();
    await expect(panel.getByText(/Model evidence review/)).toBeVisible({timeout:60000});
    let suggested = (await snapshot()).assessment.recommendation;
    if (model === 'qwen3.5:4b' && suggested.review.status!=='verified') throw new Error('The primary Ollama evidence review failed verification: '+JSON.stringify(suggested.review));

    let providerOutage = null;
    if (process.env.BLACKBOX_ASSESSMENT_PROVIDER_OUTAGE) {
      const dir = process.argv[2];
      const receipts = suggested.evidence_ids;
      const requests = fixtures.map(item => item.traffic.length);
      const assessmentID = (await snapshot()).assessment.id;
      async function signalProvider(command, receipt) {
        fs.writeFileSync(path.join(dir, command), '');
        await expect.poll(() => fs.existsSync(path.join(dir, receipt)), {timeout: 60000}).toBe(true);
      }
      await signalProvider('stop-provider', 'provider-stopped');
      await panel.getByRole('button',{name:'Review evidence and suggest next'}).click();
      await expect(panel.getByText(/Model evidence review unavailable/)).toBeVisible();
      const offline = (await snapshot()).assessment;
      if (offline.id !== assessmentID || offline.phase !== 'collecting' || offline.recommendation.endpoint !== null
          || JSON.stringify(offline.recommendation.evidence_ids) !== JSON.stringify(receipts)
          || JSON.stringify(fixtures.map(item => item.traffic.length)) !== JSON.stringify(requests))
        throw new Error('Provider outage changed stored evidence, advanced the assessment or sent HTTP traffic.');
      await signalProvider('recover-provider', 'provider-recovered');
      await panel.getByRole('button',{name:'Review evidence and suggest next'}).click();
      await expect(panel.getByText(/Model evidence review verified/)).toBeVisible({timeout:60000});
      const recovered = (await snapshot()).assessment;
      if (recovered.id !== assessmentID || JSON.stringify(recovered.recommendation.evidence_ids) !== JSON.stringify(receipts)
          || JSON.stringify(fixtures.map(item => item.traffic.length)) !== JSON.stringify(requests))
        throw new Error('Provider recovery changed stored evidence or replayed an HTTP request.');
      suggested = recovered.recommendation;
      providerOutage = {assessmentID, offlineReview:offline.recommendation.review,
        recoveredReview:suggested.review, evidenceIDs:receipts, replayedRequests:0};
    }

    await panel.getByRole('button',{name:'Pause collection'}).click();
    await expect(panel.getByText(/paused · 1 of 3 responses recorded/)).toBeVisible();
    await expect(panel.getByRole('button',{name:'Prepare HEAD observation'})).toHaveCount(0);
    if (process.env.BLACKBOX_ASSESSMENT_RESTART) {
      const dir = process.argv[2];
      fs.writeFileSync(path.join(dir, 'restart'), '');
      await expect.poll(() => fs.existsSync(path.join(dir, 'restarted')), {timeout: 60000}).toBe(true);
      const log = fs.readFileSync(path.join(dir, 'server.log'), 'utf8');
      const pair = log.match(/http:\/\/127\.0\.0\.1:\d+\/#pair=\S+/)?.[0];
      if (!pair) throw new Error('Restarted instance did not emit its pairing link.');
      await page.goto('about:blank');
      await page.goto(pair);
    } else {
      await page.reload();
    }
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await toggle.click();
    await expect(panel.getByRole('region',{name:'Observed HTTP services'})).toContainText(new URL(first.url).origin);
    if (process.env.BLACKBOX_ASSESSMENT_RESTART) {
      await expect(panel.getByText(/historical scope/)).toBeVisible();
      await expect(panel.getByRole('button',{name:'Prepare HEAD observation'})).toHaveCount(0);
      await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
      await page.getByRole('button',{name:'Scope',exact:true}).click();
      await scope.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
      await scope.getByLabel('Allowed TCP ports').fill(authorized.map(item=>new URL(item.url).port).join(','));
      await scope.getByLabel('HTTP request budget').fill('1');
      await scope.getByLabel('I am authorized').check();
      await scope.getByRole('button',{name:'Save authorization'}).click();
      await expect(scope).toBeHidden();
      await panel.getByRole('button',{name:'Continue under re-attested scope'}).click();
    }
    if (JSON.stringify((await snapshot()).assessment.recommendation)!==JSON.stringify(suggested))
      throw new Error('The saved model decision changed after recovery.');
    await expect(panel.getByText(/paused · 1 of 3 responses recorded/)).toBeVisible();
    await panel.getByRole('button',{name:'Resume collection'}).click();
    await expect(panel.getByText(/collecting · 1 of 3 responses recorded/)).toBeVisible();

    const ordered = suggested.endpoint === 3 ? [recovery,reference] : [reference,recovery];
    let count = 1;
    for (const item of ordered) {
      if (item===recovery) {
        await observe(recovery,count);
        await expect(panel.getByRole('button',{name:'Save final assessment'})).toBeDisabled();
        const partial = (await snapshot()).assessment;
        const retry = partial.progress.find(item=>item.url===recovery.url);
        if (retry.status !== 'failed' || retry.attempt.http_status !== 503 || retry.observation)
          throw new Error('HTTP 503 did not retain the failed objective attempt.');
        await expect(panel.getByRole('region',{name:'Observed HTTP services'})).toContainText(new URL(recovery.url).origin);
        recovery.setStatus(200);
      }
      count++;
      await observe(item,count);
    }
    await panel.getByRole('button',{name:'Save final assessment'}).click();
    await expect(panel.getByText('Final assessment report · '+objective)).toBeVisible({timeout:60000});
    const proof = await snapshot();
    const {report} = proof.assessment;
    const services = report.services;
    for (const item of included) {
      const service = services.find(service=>service.origin===new URL(item.url).origin);
      if (!service || service.evidence_ids.length!==item.traffic.length || !service.urls.includes(item.url))
        throw new Error('Service inventory is missing an independently observed receipt.');
    }
    if (services.length !== included.length || proof.assessment.progress.some(item=>item.status!=='completed'))
      throw new Error('Inventory or terminal objective state disagrees with the lab.');
    const expected = new Set([first.url+' csp', first.url+' framing', recovery.url+' framing', recovery.url+' nosniff']);
    const actual = new Set(report.findings.flatMap(group => group.sources.map(source=>source.url+' '+group.code)));
    const falsePositives = [...actual].filter(item=>!expected.has(item));
    const falseNegatives = [...expected].filter(item=>!actual.has(item));
    if (falsePositives.length || falseNegatives.length || report.observations.length!==3)
      throw new Error('The final report disagrees with fixture ground truth.');
    if (model==='qwen3.5:4b' && report.model_review.status!=='verified') throw new Error('The final Ollama prioritization was not verified: '+JSON.stringify(report.model_review));
    const receipts = proof.events.filter(event=>event.type==='tool_command'&&event.argv?.[0].endsWith('/curl'));
    const model_trace = receipts.map(receipt => {
      const run = proof.journal.filter(event => event.run_id === receipt.run_id);
      const tool = run.find(event => event.type === 'tool_finished' && event.tool_id === receipt.tool_id);
      const started = run.find(event => event.type === 'tool_started' && event.tool_id === receipt.tool_id);
      return {endpoint: started.args.url, status: tool.evidence?.[0]?.status, evidence_id: receipt.tool_id,
        modelResponseCount: run.filter(e=>e.type==='model_response').length,
        metrics: run.filter(e=>e.type==='metrics'),
        proposed: run.filter(e=>e.type==='model_tool_proposed').flatMap(e=>e.calls),
        networkDispatchCount: run.filter(e=>e.type==='tool_command' && e.argv?.[0].endsWith('/curl')).length};
    });
    const measuredStatuses = included.map(item=>item.traffic.map(request=>request.status));
    if (receipts.length!==4 || listenerOnly.traffic.length || outside.traffic.length || JSON.stringify(measuredStatuses)!=='[[200],[200],[503,200]]'
      || included.some(item=>item.traffic.some(request=>request.method!=='HEAD'||request.path!=='/status')))
      throw new Error('The transport evidence does not match the four manually approved requests.');

    await page.reload();
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await toggle.click();
    await expect(panel.getByText('Final assessment report · '+objective)).toBeVisible();
    // Re-attestation closes the old authorization, but final evidence remains readable.
    await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
    await page.getByRole('button',{name:'Scope',exact:true}).click();
    await scope.getByLabel('I am authorized').check();
    await scope.getByRole('button',{name:'Save authorization'}).click();
    await expect(scope).toBeHidden();
    await expect(panel.getByText(/historical scope · 3 of 3 responses recorded/)).toBeVisible();
    const historical = (await snapshot()).assessment;
    if (historical.current || historical.ready ||
        historical.progress.some((item,i)=>item.status!=='completed' ||
          item.observation?.evidence_id!==report.observations[i].evidence_id) ||
        included.some((item,i)=>item.traffic.length!==measuredStatuses[i].length))
      throw new Error('Scope renewal changed historical evidence or sent a request.');
    // Exercise a real curl deadline, then cancel a separately approved retry in flight.
    const timeoutURL = new URL('/timeout', first.url).href;
    await panel.getByLabel('Assessment objective').fill('Verify timeout and cancellation evidence');
    await urls.fill([timeoutURL,reference.url].join('\n'));
    await panel.getByRole('button',{name:'Create assessment plan'}).click();
    await panel.getByRole('button',{name:'Approve listed endpoints'}).click();
    first.setStatus(null);
    async function beginStalled() {
      const before = first.traffic.length;
      const row = panel.getByRole('listitem').filter({hasText:timeoutURL+' · Pending evidence'}).first();
      await row.getByRole('button',{name:'Prepare HEAD observation'}).click();
      await run.click();
      await page.locator('.tool-card.approval').filter({hasText:timeoutURL})
        .getByRole('button',{name:'Approve once'}).click();
      await expect.poll(()=>first.traffic.length).toBe(before+1);
    }
    await beginStalled();
    await expect.poll(async ()=>(await snapshot()).assessment.progress[0].attempt?.tool_status,
      {timeout:30000}).toBe('failed');
    const timeoutProof = await snapshot();
    const timeoutAttempt = timeoutProof.assessment.progress[0].attempt;
    const timedOut = timeoutProof.events.find(e=>e.type==='tool_finished' && e.tool_id===timeoutAttempt.tool_id);
    if (timedOut?.exit_code !== 28 || !timedOut.stderr || timeoutProof.assessment.services.length)
      throw new Error('Timed-out curl did not retain its failure receipt.');
    await beginStalled();
    await panel.getByRole('button',{name:'Cancel assessment'}).click();
    await expect.poll(async ()=>(await snapshot()).assessment.progress[0].attempt?.tool_status).toBe('cancelled');
    const cancelled = (await snapshot()).assessment;
    if (cancelled.phase!=='cancelled' || cancelled.report || cancelled.services.length ||
        cancelled.progress.some(item=>item.status!=='blocked')) throw new Error('Cancelled assessment claimed evidence.');
    console.log(JSON.stringify({model,report,suggested,model_trace,requestedHead:receipts.length,falsePositives,falseNegatives,
      unexpectedRequests:outside.traffic.length, timeout:{exit_code:timedOut.exit_code, stderr:timedOut.stderr, receipt:timedOut.tool_id},
      cancelled:cancelled.progress[0].attempt, outcomes:included.map(item=>({url:item.url,traffic:item.traffic.filter(request=>request.path==='/status')})),
      providerOutage, persistedAfterReload:true, retainedAfterScopeRenewal:true, loopbackRouteVerified:true, loopbackRejectedAsVPN:true}));
  } finally {
    for (const item of fixtures) item.close();
  }
}

(async () => {
  const launchLog=fs.readFileSync(path.join(process.argv[2],'server.log'),'utf8');
  const link=launchLog.match(/http:\/\/127\.0\.0\.1:\d+\/#pair=\S+/)?.[0];
  if (!link) throw new Error('Disposable server did not emit a pairing link.');
  const browser=await chromium.launch({executablePath:process.env.BLACKBOX_CHROMIUM||'/usr/bin/chromium'});
  try {
    const page=await browser.newPage({viewport:{width:1440,height:960}});
    const errors=[];
    page.on('pageerror', error=>errors.push(error.name));
    await page.goto(link);
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const settings=page.getByRole('dialog',{name:'Settings'});
    await settings.getByLabel('Execution mode').selectOption('manual');
    await settings.getByRole('button',{name:'Save settings'}).click();
    await expect(settings).toBeHidden();
    const models=(process.env.BLACKBOX_ASSESSMENT_MODELS || 'qwen3.5:4b,huihui_ai/qwen3-abliterated:4b').split(',');
    for (const model of models) await verify(page,model);
    if (errors.length) throw new Error('Unexpected Chromium exceptions: '+JSON.stringify(errors));
  } finally { await browser.close(); }
})().catch(error=>{console.error(error.message);process.exitCode=1;});
