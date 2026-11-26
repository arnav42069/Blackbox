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
  const [first,reference,recovery,outside] = fixtures;
  const included = fixtures.slice(0,3);
  try {
    await page.getByRole('button',{name:'+ New session',exact:true}).click();
    const selected = page.getByLabel('Model',{exact:true});
    await selected.selectOption(model);
    await expect(selected).toHaveValue(model);
    await page.getByRole('button',{name:'Scope',exact:true}).click();
    const scope = page.getByRole('dialog',{name:'Authorize session scope'});
    await scope.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
    await scope.getByLabel('Allowed TCP ports').fill(included.map(item=>new URL(item.url).port).join(','));
    await scope.getByLabel('HTTP request budget').fill('1');
    await scope.getByLabel('I am authorized').check();
    await scope.getByRole('button',{name:'Save authorization'}).click();
    await expect(scope).toBeHidden();

    const toggle = page.getByRole('button',{name:'Defensive assessment',exact:true});
    const panel = page.getByRole('region',{name:'Defensive assessment'});
    if (!(await panel.isVisible())) await toggle.click();
    const objective = 'Review response header configuration on three known endpoints';
    await panel.getByLabel('Assessment objective').fill(objective);
    const urls = panel.getByLabel('Known endpoint URLs, one per line');
    await urls.fill([first.url,outside.url].join('\n'));
    await panel.getByRole('button',{name:'Create assessment plan'}).click();
    await expect(panel.getByRole('alert')).toContainText('exact host and port');
    await urls.fill(included.map(item=>item.url).join('\n'));
    await panel.getByRole('button',{name:'Create assessment plan'}).click();
    await panel.getByRole('button',{name:'Approve listed endpoints'}).click();
    await expect(panel.getByText(/collecting · 0 of 3 responses recorded/)).toBeVisible();
    if (included.some(item=>item.traffic.length)) throw new Error('The assessment dispatched unapproved HTTP traffic.');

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
        return {assessment:value.assessment, events:session.events.filter(event=>event.tool_id && toolIDs.has(event.tool_id))};
      });
    }

    await observe(first,1);
    await panel.getByRole('button',{name:'Review evidence and suggest next'}).click();
    await expect(panel.getByText(/Model evidence review/)).toBeVisible({timeout:60000});
    const suggested = (await snapshot()).assessment.recommendation;
    if (model === 'qwen3.5:4b' && suggested.review.status!=='verified') throw new Error('The primary Ollama evidence review failed verification.');

    await panel.getByRole('button',{name:'Pause collection'}).click();
    await expect(panel.getByText(/paused · 1 of 3 responses recorded/)).toBeVisible();
    await expect(panel.getByRole('button',{name:'Prepare HEAD observation'})).toHaveCount(0);
    await page.reload();
    await toggle.click();
    await expect(panel.getByText(/paused · 1 of 3 responses recorded/)).toBeVisible();
    await panel.getByRole('button',{name:'Resume collection'}).click();
    await expect(panel.getByText(/collecting · 1 of 3 responses recorded/)).toBeVisible();

    const ordered = suggested.endpoint === 3 ? [recovery,reference] : [reference,recovery];
    let count = 1;
    for (const item of ordered) {
      if (item===recovery) {
        await observe(recovery,count);
        await expect(panel.getByRole('button',{name:'Save final assessment'})).toBeDisabled();
        recovery.setStatus(200);
      }
      count++;
      await observe(item,count);
    }
    await panel.getByRole('button',{name:'Save final assessment'}).click();
    await expect(panel.getByText('Final assessment report · '+objective)).toBeVisible({timeout:60000});
    const proof = await snapshot();
    const {report} = proof.assessment;
    const expected = new Set([first.url+' csp', first.url+' framing', recovery.url+' framing', recovery.url+' nosniff']);
    const actual = new Set(report.findings.flatMap(group => group.sources.map(source=>source.url+' '+group.code)));
    const falsePositives = [...actual].filter(item=>!expected.has(item));
    const falseNegatives = [...expected].filter(item=>!actual.has(item));
    if (falsePositives.length || falseNegatives.length || report.observations.length!==3)
      throw new Error('The final report disagrees with fixture ground truth.');
    if (model==='qwen3.5:4b' && report.model_review.status!=='verified') throw new Error('The final Ollama prioritization was not verified.');
    const receipts = proof.events.filter(event=>event.type==='tool_command'&&event.argv?.[0].endsWith('/curl'));
    const measuredStatuses = included.map(item=>item.traffic.map(request=>request.status));
    if (receipts.length!==4 || outside.traffic.length || JSON.stringify(measuredStatuses)!=='[[200],[200],[503,200]]'
      || included.some(item=>item.traffic.some(request=>request.method!=='HEAD'||request.path!=='/status')))
      throw new Error('The transport evidence does not match the four manually approved requests.');

    await page.reload();
    await toggle.click();
    await expect(panel.getByText('Final assessment report · '+objective)).toBeVisible();
    console.log(JSON.stringify({model,report,suggested,requestedHead:receipts.length,falsePositives,falseNegatives,
      unexpectedRequests:outside.traffic.length, outcomes:included.map(item=>({url:item.url,traffic:item.traffic})),
      persistedAfterReload:true}));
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
