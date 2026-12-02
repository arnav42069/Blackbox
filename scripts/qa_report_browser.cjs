/* Real model and real Chromium. The fixture logs every request independently. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const {chromium} = require(path.join(process.cwd(), 'frontend/node_modules/playwright'));
const {expect} = require(path.join(process.cwd(), 'frontend/node_modules/@playwright/test'));

async function fixture(handler) {
  const traffic = [];
  const server = http.createServer((req, res) => {
    traffic.push({method: req.method, path: req.url});
    handler(req, res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {traffic, port, url: `http://127.0.0.1:${port}/detections`,
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); })};
}

async function verify() {
  const log = fs.readFileSync(path.join(process.argv[2], 'server.log'), 'utf8');
  const pairing = log.match(/http:\/\/127\.0\.0\.1:\d+\/#pair=\S+/)?.[0];
  assert(pairing, 'Disposable BlackBox instance did not provide pairing.');
  const outside = await fixture((_req,res) => res.end());
  const report = await fixture((req,res) => {
    if (req.url !== '/detections') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {'content-type':'text/html; charset=utf-8'});
    res.end(`<!doctype html><html lang="en"><title>Training detections</title><body>
      <h1>Detection reports</h1>
      <button id="show">Show detection report</button>
      <section aria-live="polite" id="report"></section>
      <img alt="" src="${outside.url}">
      <script>
        document.querySelector('#show').addEventListener('click', () => {
          const status = ['Review', 'complete'].join(' ');
          const table = document.createElement('table');
          const row = table.insertRow();
          row.insertCell().textContent = 'Alert 17';
          row.insertCell().textContent = status;
          document.querySelector('#report').replaceChildren(table);
        });
      </script></body></html>`);
  });
  const browser = await chromium.launch({executablePath: process.env.BLACKBOX_CHROMIUM || '/usr/bin/chromium'});
  try {
    const page = await browser.newPage({viewport:{width:1440,height:960}});
    page.setDefaultTimeout(45000);
    const button = (name) => page.getByRole('button',{name,exact:true});
    await page.goto(pairing);
    await button('Settings').click();
    const settings = page.getByRole('dialog',{name:'Settings'});
    await settings.getByLabel('Execution mode').selectOption('manual');
    await settings.getByRole('button',{name:'Save settings'}).click();
    await expect(settings).toBeHidden();
    await button('+ New session').click();
    await expect(page.getByLabel('Model',{exact:true})).toHaveValue('qwen3.5:4b');
    await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
    await button('Scope').click();
    const scope = page.getByRole('dialog',{name:'Authorize session scope'});
    await scope.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
    await scope.getByLabel('Allowed TCP ports').fill(String(report.port));
    await scope.getByLabel('HTTP request budget').fill('2');
    await scope.getByLabel('I am authorized').check();
    await scope.getByRole('button',{name:'Save authorization'}).click();
    await expect(scope).toBeHidden();

    const panel = page.getByRole('region',{name:'Report browser'});
    const action = (name) => panel.getByRole('button',{name,exact:true});
    const proposals = panel.getByRole('region',{name:'Proposed browser action'});
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await button('Report browser').click();
    await panel.getByLabel('Review objective').fill('Click the Show detection report button and read the status for Alert 17.');
    await panel.getByLabel('Expected text in the rendered report').fill('Review complete');
    const urls = panel.getByLabel('Authorized report URLs, one per line');
    await urls.fill(outside.url);
    await action('Create browser review').click();
    await expect(panel.getByRole('alert')).toBeVisible();
    assert.deepEqual(outside.traffic,[]);
    await urls.fill(report.url);
    await action('Create browser review').click();
    await action('Propose next action').click();
    await expect(proposals).toContainText('browser.open');
    assert.deepEqual(report.traffic,[]);
    await action('Approve this action').click();
    const observed = panel.getByLabel('Rendered page text');
    await expect(observed).toContainText('Show detection report');
    await expect(observed).not.toContainText('Review complete');
    assert.deepEqual(report.traffic,[{method:'GET',path:'/detections'}]);
    await action('Capture page screenshot').click();
    const image = panel.getByAltText('Rendered report screenshot');
    await expect(image).toBeVisible();
    assert(await image.evaluate(async node => {
      await node.decode();
      return node.src.startsWith('blob:') && node.naturalWidth > 0 && node.naturalHeight > 0;
    }));
    await action('Propose next action').click();
    await expect(proposals).toContainText('browser.click',{timeout:65000});
    await expect(proposals).toContainText('Show detection report');
    await expect(observed).not.toContainText('Review complete');
    await action('Approve this action').click();
    await expect(observed).toContainText('Review complete');
    await expect(panel.getByRole('status')).toContainText('Review completed');
    await panel.getByText('Observed tables',{exact:true}).click();
    await expect(panel.getByRole('table')).toContainText('Alert 17');
    const proof = await page.evaluate(async () => {
      const headers = {Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'),'X-BlackBox-Origin':location.origin};
      const sessions = await (await fetch('/api/sessions',{headers})).json();
      const model = sessions[0].model;
      const view = await (await fetch('/api/sessions/'+sessions[0].id+'/report-browser',{headers})).json();
      return {model,review:view.review};
    });
    assert.equal(proof.review.status,'completed');
    const click = proof.review.history.find(e => e.tool==='browser.click');
    assert(click?.evidence_id && click.proposal.inference.eval_count > 0);
    const replayStatus = await page.evaluate(async ({id}) => {
      const headers = {Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'),
        'X-BlackBox-Origin':location.origin,'Content-Type':'application/json'};
      const sessions = await (await fetch('/api/sessions',{headers})).json();
      return (await fetch('/api/sessions/'+sessions[0].id+'/report-browser/approve',
        {method:'POST', headers, body:JSON.stringify({proposal_id:id})})).status;
    }, click.proposal);
    assert.equal(replayStatus,400);
    assert.deepEqual(outside.traffic,[]);
    assert.deepEqual(report.traffic,[{method:'GET',path:'/detections'}]);
    await page.reload();
    await page.getByRole('button', {name: 'Session tools', exact: true}).click();
    await button('Report browser').click();
    await expect(observed).toContainText('Review complete');
    console.log(JSON.stringify({model:proof.model,reviewId:proof.review.id,status:proof.review.status,history:proof.review.history,
      observation:proof.review.observation,requests:report.traffic,outsideRequests:outside.traffic.length,
      screenshotVerified:true,persistedAfterReload:true,replayRejected:replayStatus===400}));
  } finally {
    await browser.close();
    await Promise.all([report.close(),outside.close()]);
  }
}

verify().catch(error => {console.error(error.message);process.exitCode=1;});
