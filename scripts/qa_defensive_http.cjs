/* Real Chromium, real Ollama and one operator-approved HEAD against a disposable HTTP fixture. */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(path.join(process.cwd(), 'frontend/node_modules/playwright'));
const {expect} = require(path.join(process.cwd(), 'frontend/node_modules/@playwright/test'));

function fixture() {
  const traffic = [];
  const server = http.createServer((request, response) => {
    traffic.push({method:request.method, path:request.url});
    response.writeHead(200, {'content-type':'text/html; charset=utf-8','x-content-type-options':'nosniff','content-length':'0'});
    response.end();
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    url:'http://127.0.0.1:'+server.address().port+'/status', traffic, close: () => server.close(),
  })));
}

(async () => {
  const launchLog = fs.readFileSync(path.join(process.argv[2], 'server.log'), 'utf8');
  const pairing = launchLog.match(/http:\/\/127\.0\.0\.1:\d+\/#pair=\S+/)?.[0];
  if (!pairing) throw new Error('The disposable BlackBox instance has no pairing link.');
  const primary = await fixture();
  const unapproved = await fixture();
  const browser = await chromium.launch({executablePath:process.env.BLACKBOX_CHROMIUM || '/usr/bin/chromium'});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:960}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.name));
    await page.goto(pairing);
    await expect(page.getByLabel('Model',{exact:true})).toHaveValue('qwen3.5:4b');
    await page.getByRole('button',{name:'Settings',exact:true}).click();
    const settings = page.getByRole('dialog',{name:'Settings'});
    await settings.getByLabel('Execution mode').selectOption('manual');
    await settings.getByRole('button',{name:'Save settings'}).click();
    await expect(settings).toBeHidden();

    async function scopeFor(endpoint) {
      await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
      await page.getByRole('button',{name:'Scope',exact:true}).click();
      const scope = page.getByRole('dialog',{name:'Authorize session scope'});
      await scope.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
      await scope.getByLabel('Allowed TCP ports').fill(new URL(endpoint).port);
      await scope.getByLabel('HTTP request budget').fill('1');
      await scope.getByLabel('I am authorized').check();
      await scope.getByRole('button',{name:'Save authorization'}).click();
      await expect(scope).toBeHidden();
    }

    async function requestHead(endpoint) {
      await page.getByLabel('Message',{exact:true}).fill('Read the HTTP headers at '+endpoint+' with one HEAD request.');
      await page.getByRole('button',{name:'RUN',exact:true}).click();
    }

    const terminal = page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'});
    await scopeFor(primary.url);
    await requestHead(unapproved.url);
    await expect(terminal).toContainText('Blocked');
    if (unapproved.traffic.length) throw new Error('An out-of-scope endpoint received a request.');

    await requestHead(primary.url);
    const approval = page.locator('.tool-card.approval').filter({hasText:'web.inspect'});
    await expect(approval).toContainText(primary.url);
    await expect(approval).toContainText('"HEAD"');
    if (primary.traffic.length) throw new Error('Network access occurred before manual approval.');
    await approval.getByRole('button',{name:'Approve once'}).click();
    await expect(terminal).toContainText('Completed');

    const toggle = page.getByRole('button',{name:'HTTP evidence review',exact:true});
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await toggle.click();
    const review = page.getByRole('region',{name:'HTTP evidence review'});
    await expect(review.getByLabel('Approved HEAD observation')).toBeVisible();
    const sourceId = await review.getByLabel('Approved HEAD observation').inputValue();
    await review.getByRole('button',{name:'Generate defensive report'}).click();
    await expect(review.getByText('Model prioritization verified · qwen3.5:4b')).toBeVisible({timeout:45000});
    await expect(review.getByRole('row').filter({hasText:'Content Security Policy header'})).toContainText('missing');
    await expect(review.getByRole('row').filter({hasText:'Framing protection directive'})).toContainText('missing');
    await expect(review.getByText('Content-Type text/html; charset=utf-8')).toBeVisible();
    await expect(review.getByRole('row').filter({hasText:'MIME sniffing protection'})).toContainText('nosniff');
    await expect(review.getByRole('row').filter({hasText:'HTTP Strict Transport Security'})).toContainText('not assessed');

    const proof = await page.evaluate(async evidence => {
      const headers={Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'),'X-BlackBox-Origin':location.origin};
      const sessions=await (await fetch('/api/sessions',{headers})).json();
      const base='/api/sessions/'+sessions[0].id;
      const session=await (await fetch(base,{headers})).json();
      const history=await (await fetch(base+'/defensive-http-review',{headers})).json();
      const source=session.events.filter(event=>event.tool_id===evidence);
      return {report:history.reports[0], argv:source.find(event=>event.type==='tool_command')?.argv,
        sourceEventTypes:source.map(event=>event.type)};
    }, sourceId);
    if (proof.report.evidence_id!==sourceId || !proof.argv?.[0].endsWith('/curl')
      || proof.argv.at(-1)!==primary.url || !proof.sourceEventTypes.includes('approval_required'))
      throw new Error('Report did not match the real approved curl evidence.');

    await scopeFor(unapproved.url);
    await expect(review.getByText(/Historical report/)).toBeVisible();
    await expect(review.getByRole('button',{name:'Generate defensive report'})).toHaveCount(0);
    await page.reload();
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await toggle.click();
    await expect(review.getByText(/Historical report/)).toBeVisible();
    if (JSON.stringify(primary.traffic)!==JSON.stringify([{method:'HEAD', path:'/status'}]) || unapproved.traffic.length || errors.length)
      throw new Error('Unexpected fixture traffic or Chromium errors.');

    console.log(JSON.stringify({...proof, fixtureTraffic:primary.traffic, outOfScopeRequests:unapproved.traffic.length,
      persistedAfterReload:true, browserErrors:errors.length}));
  } finally {
    await browser.close();
    primary.close();
    unapproved.close();
  }
})().catch(error => {console.error(error.message);process.exitCode=1;});
