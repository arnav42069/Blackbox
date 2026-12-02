// Exercise the installed UI and independently check its disposable SQLite process receipts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { chromium, expect } = require(path.join(process.cwd(), 'frontend/node_modules/@playwright/test'));

const prompt = "In the disposable local fixture, propose exactly four calls in order: pwd, timeout (the bounded timeout test), fail (the intentional missing-file test), then echo_result to print that failure’s measured exit code and stderr. Supply no literal echo text. After approval, summarize the recorded results.";
const instance = process.argv[2];
const pairing = fs.readFileSync(path.join(instance, 'server.log'), 'utf8').match(/http:\/\/127\.0\.0\.1:\d+\/#pair=\S+/)?.[0];
if (!pairing) throw new Error('No pairing link in the disposable instance log');

async function main() {
  const origin = new URL(pairing).origin;
  const browser = await chromium.launch({executablePath: process.env.BLACKBOX_CHROMIUM || '/usr/bin/chromium'});
  const db = new DatabaseSync(path.join(instance, 'data/blackbox.db'), {readOnly: true});
  try {
    const context = await browser.newContext({viewport: {width:390, height:844}, isMobile:true, hasTouch:true});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pairing);
    async function openDiagnostics() {
      const menu = page.getByRole('button', {name:'Session tools',exact:true});
      const button = page.getByRole('button', {name:'Command diagnostics',exact:true});
      await menu.or(button).first().waitFor();
      if (await menu.isVisible()) await menu.tap();
      await button.tap();
    }
    await openDiagnostics();
    const panel = page.getByRole('region', {name:'Command diagnostics'});
    const approve = panel.getByRole('button', {name:'Approve and run diagnostics'});
    async function propose() {
      await panel.getByLabel('Diagnostic request').fill(prompt);
      await panel.getByRole('button', {name:'Propose commands'}).tap();
      await expect(approve).toBeVisible({timeout:90000});
      const plan = db.prepare('SELECT * FROM diagnostic_runs ORDER BY created_at DESC LIMIT 1').get();
      assert.equal(plan.model, 'qwen3.5:4b');
      assert.deepEqual(JSON.parse(plan.commands_json), ['pwd','timeout','fail','echo_result'].map(command=>({command})));
      assert.deepEqual(JSON.parse(plan.results_json), []);
      return plan;
    }
    const plan = await propose();
    await approve.tap();
    const [pwd, failed, echoed] = [0,2,3].map(i => panel.locator('.diagnostic-command').nth(i));
    await expect(echoed.getByLabel('stdout',{exact:true})).toContainText('stderr:', {timeout:20000});
    await expect(panel.getByRole('status')).toContainText('Run running');
    const liveFailure = await failed.getByLabel('stderr',{exact:true}).textContent();
    const liveEcho = await echoed.getByLabel('stdout',{exact:true}).textContent();
    assert.match(liveFailure, /No such file or directory/);
    assert.ok(liveEcho.includes(liveFailure.trim()));
    assert.ok((await pwd.getByLabel('stdout',{exact:true}).textContent()).includes('/blackbox-command-'));
    await expect(panel.getByRole('status')).toContainText('Run partial', {timeout:90000});
    await expect(panel.getByText('Model interpretation matched process evidence')).toBeVisible();
    const liveRecord = db.prepare('SELECT * FROM diagnostic_runs WHERE id=?').get(plan.id);
    const liveResults = JSON.parse(liveRecord.results_json);
    // Repeat the same prompt. Leave immediately after approval while the bounded
    // timeout test is still pending or running; the two subsequent tools must run offline.
    const offlinePlan = await propose();
    const accepted = page.waitForResponse(response => response.url().endsWith('/diagnostics/run') && response.status() === 202);
    await approve.tap();
    await accepted;
    // Leaving the document closes its authenticated event stream. No page or API polls
    // this instance while SQLite independently witnesses completion of the model review.
    await context.setOffline(true);
    await page.goto('about:blank');
    const offlineStart = Date.now();
    const read = () => db.prepare('SELECT * FROM diagnostic_runs WHERE id=?').get(offlinePlan.id);
    assert.equal(read().status, 'running');
    await expect.poll(() => read().status, {timeout:90000}).toBe('partial');
    const record = read();
    const reviewedAt = Math.round(record.ended_at * 1000);
    const [location, timeout, failure, recovery] = JSON.parse(record.results_json);
    assert.ok(reviewedAt >= offlineStart);
    const verify = JSON.parse(record.review_json);
    assert.equal(verify.verified, true, JSON.stringify(verify));
    assert.deepEqual(verify.reported.statuses, ['success','timed_out','failed','success']);
    assert.equal(location.exit_code, 0);
    assert.ok(timeout.exit_code < 0 && timeout.summary === 'Tool timed out');
    assert.ok(failure.exit_code !== 0 && failure.stdout === '');
    assert.equal(failure.stderr, liveFailure);
    assert.equal(recovery.source_evidence_id, failure.id);
    assert.equal(recovery.exit_code, 0);
    assert.equal(recovery.stdout, 'exit ' + failure.exit_code + ' | stderr: ' + failure.stderr);
    assert.equal(verify.reported.echo, recovery.stdout.trimEnd());
    assert.equal(fs.existsSync(location.stdout.trim()), false, 'Disposable directory survived');
    const stream = db.prepare('SELECT id,type,payload_json,created_at FROM event_journal WHERE session_id=? ORDER BY id').all(plan.session_id)
      .map(row => ({id:row.id,type:row.type,at:row.created_at,...JSON.parse(row.payload_json)})).filter(row => row.diagnostic_id===offlinePlan.id);
    for (const result of [failure, recovery]) {
      const spawn = stream.find(e => e.type === 'diagnostic_argv' && e.evidence_id === result.id);
      assert.ok(spawn.at * 1000 >= offlineStart, 'Expected a new subprocess after the browser disconnected');
    }
    for (const result of [location,failure,recovery]) {
      const events = stream.filter(e => e.evidence_id === result.id);
      assert.deepEqual(events.map(e=>e.type), ['diagnostic_started','diagnostic_argv','diagnostic_output','diagnostic_result']);
      const chunk = events[2];
      assert.equal(chunk.chunk, result[chunk.stream]);
    }
    const offlineEnd = Date.now();
    await context.setOffline(false);
    await page.goto(origin);
    await openDiagnostics();
    await expect(panel.getByRole('status')).toContainText('Run partial');
    await expect(panel.getByText('Model interpretation matched process evidence')).toBeVisible();
    await expect(echoed.getByLabel('stdout',{exact:true})).toHaveText(liveEcho.trim());
    await page.reload();
    await openDiagnostics();
    await expect(panel.getByRole('status')).toContainText('Run partial');
    await expect(failed).toContainText(failure.id.slice(0,12));
    assert.equal(db.prepare("SELECT count(*) n FROM event_journal WHERE type='diagnostic_started'").get().n,8);
    assert.equal(db.prepare('SELECT count(*) n FROM tool_events').get().n,0);
    assert.deepEqual(errors, []);
    console.log(JSON.stringify({prompt,model:plan.model,planTurns:[plan.planning_turns,offlinePlan.planning_turns],run:offlinePlan.id,liveRun:plan.id,liveResults,
      beforeApproval:[],results:[location,timeout,failure,recovery],review:verify,eventStream:stream,
      observedInRunningUI:{stderr:liveFailure,dependentStdout:liveEcho},offlineStart,reviewedAt,offlineEnd,
      reloadedWithoutReplay:true,fixtureRemoved:true,terminalStatus:record.status},null,2));
  } finally {
    db.close();
    await browser.close();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
