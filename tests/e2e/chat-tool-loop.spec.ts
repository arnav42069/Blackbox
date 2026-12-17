import {test,expect,rePairFixture} from './helpers';

test('chat executes host tool with evidence and persists history',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.getByLabel('Message',{exact:true}).fill('Run host preflight');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('Verified host preflight complete');
  await expect(page.locator('.tool-card.success')).toContainText('host.preflight');
  await page.reload();
  await expect(page.locator('.message.assistant')).toContainText('Verified host preflight complete');
});

test('scope denial is visible and execution stops',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await page.getByRole('button',{name:'Scope',exact:true}).click();
  await page.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
  await page.getByLabel('I am authorized').check();
  await page.getByRole('button',{name:'Save authorization'}).click();
  await expect(page.getByRole('dialog',{name:'Authorize session scope'})).toBeHidden();
  await page.getByLabel('Message',{exact:true}).fill('Try outside scope');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('Action denied');
  await expect(page.locator('.tool-card.denied')).toContainText('outside authorized scope');
});

test('Stop cancels a pending model request',async({page})=>{
  await page.getByLabel('Message',{exact:true}).fill('slow request');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await page.getByRole('button',{name:'STOP',exact:true}).click();
  await expect(page.getByRole('button',{name:'RUN',exact:true})).toBeVisible();
  const toggle=page.getByRole('button',{name:'Activity',exact:true});
  if(await toggle.isVisible())await toggle.click();
  await expect(page.locator('.activity-log')).toContainText('run cancelled');
});

test('Retry starts a new bounded run',async({page})=>{
  await page.getByLabel('Message',{exact:true}).fill('Run host preflight');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toHaveCount(1);
  await page.getByRole('button', {name: 'Session tools', exact: true}).click();
  await page.getByRole('button',{name:'Retry last message'}).click();
  await expect(page.locator('.message.assistant')).toHaveCount(2);
});

test('Ollama unavailable has actionable diagnostics',async({page})=>{
  await page.route('**/api/preflight',route=>route.fulfill({json:{conversation_protocol:1,ollama:{connected:false,message:'Ollama unavailable. Run ollama serve'}}}));
  await page.reload();
  await expect(page.locator('.banner')).toContainText('Ollama unavailable');
  await expect(page.locator('.banner')).toHaveText(/^Ollama unavailable\. Run ollama serveRetry connection$/);
  await expect(page.getByRole('button',{name:'RUN',exact:true})).toBeDisabled();
});

test('old backend conversation protocol has an actionable restart warning',async({page})=>{
  await page.route('**/api/preflight',async route=>{
    const response=await route.fetch();
    const body=await response.json();
    delete body.conversation_protocol;
    await route.fulfill({json:body});
  });
  await page.reload();
  await expect(page.locator('.banner')).toContainText('blackbox restart');
});

test('room goal checkpoints and continues with linked tool evidence',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await page.getByRole('button',{name:'Scope',exact:true}).click();
  await page.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
  await page.getByLabel('I am authorized').check();
  await page.getByLabel('HTTP request budget (1–500)').fill('1');
  await page.getByRole('button',{name:'Save authorization'}).click();
  await expect(page.getByRole('dialog',{name:'Authorize session scope'})).toBeHidden();
  await page.getByLabel('Message',{exact:true}).fill('Solve the authorized lab at http://127.0.0.1:8080/ and retrieve flag.txt');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('Goal checkpoint saved');
  await expect(page.getByRole('button',{name:'Continue goal'})).toBeVisible();
  await page.getByRole('button',{name:'Continue goal'}).click();
  await expect(page.locator('.message.assistant').last()).toContainText('THM{browser_goal_evidence}');
  await expect(page.locator('.message.assistant').last().locator('.conversation-tools')).toContainText('web.inspect');
  await expect(page.locator('.goal-status')).toContainText('completed');
  await page.reload();
  await expect(page.locator('.message.assistant').last()).toContainText('THM{browser_goal_evidence}');
});

test('invalid workspace tool arguments recover without repeating execution',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.getByLabel('Message',{exact:true}).fill('Read workspace file recovery-notes.txt');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant').last()).toContainText('controlled workspace evidence');
  await expect(page.locator('.message.assistant').last()).toContainText('No remote file access');
  await expect(page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'})).toContainText('Completed');
  await expect(page.locator('.tool-recovery')).toContainText(['validation','IDENTICAL_FAILURE_SUPPRESSED']);
  await expect(page.locator('.tool-card.success').filter({hasText:'workspace.read'})).toHaveCount(1);
  await page.reload();
  await expect(page.locator('.message.assistant').last()).toContainText('controlled workspace evidence');
});

test('a delayed send preserves the draft in another session', async ({page}) => {
  const composer = page.getByLabel('Message', {exact: true});
  const run = page.getByRole('button', {name: 'RUN', exact: true});
  const terminal = page.locator('.pane-title').filter({hasText: 'TERMINAL / CHAT'});
  async function nameSession(message: string) {
    await composer.fill(message);
    await run.click();
    const row = page.locator('.session-row').filter({hasText: message});
    await expect(row).toHaveClass(/active/);
    await expect(terminal).toContainText('Completed');
    return row;
  }
  const first = await nameSession('Hello from session one');
  await page.getByRole('button', {name: '+ New session', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'READY // WAITING FOR INPUT'})).toBeVisible();
  const second = await nameSession('Hello from session two');
  await composer.fill('Draft in the new session');
  await first.click();
  await expect(first).toHaveClass(/active/);
  await composer.fill('Another message in session one');

  let received = () => {};
  let release = () => {};
  const intercepted = new Promise<void>(resolve => { received = resolve; });
  const delay = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/messages', async route => {
    received();
    await delay;
    await route.continue();
  });

  await run.click();
  try {
    await intercepted;
    await second.click();
    await expect(second).toHaveClass(/active/);
    await expect(composer).toHaveValue('Draft in the new session');
  } finally {
    release();
  }
  await expect(composer).toBeEnabled();
  await expect(composer).toHaveValue('Draft in the new session');
});

test('journal reconnect does not rerun a finished tool',async({page,context})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.getByLabel('Message',{exact:true}).fill('Run host preflight');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.tool-card.success')).toHaveCount(1);
  await context.setOffline(true);
  await page.waitForTimeout(100);
  await context.setOffline(false);
  await page.waitForTimeout(1200);
  await expect(page.locator('.tool-card.success')).toHaveCount(1);
  await expect(page.locator('.message.assistant')).toHaveCount(1);
});

test('authorized lab inspection streams an evidence-grounded Markdown answer',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await page.getByRole('button',{name:'Scope',exact:true}).click();
  await page.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
  await page.getByLabel('I am authorized').check();
  await page.getByRole('button',{name:'Save authorization'}).click();
  await expect(page.getByRole('dialog',{name:'Authorize session scope'})).toBeHidden();
  await page.getByLabel('Message',{exact:true}).fill('Perform an authorized lab inspection and explain the evidence');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('Inspected the authorized lab');
  await expect(page.locator('.message.assistant .stream-cursor')).toBeVisible();
  await expect(page.getByRole('button',{name:'STOP',exact:true})).toBeVisible();
  await expect(page.locator('.tool-card.success')).toContainText('web.inspect');
  await expect(page.locator('.message.assistant')).toContainText('Next step: review the application within scope');
  await expect(page.locator('.message.assistant table').first()).toBeVisible();
  const pythonBlock=page.locator('.message.assistant .code-block').filter({has:page.locator('small',{hasText:/^python$/})});
  await expect(pythonBlock.locator('.syntax-string')).toHaveCount(1);
  await expect(pythonBlock.getByRole('button',{name:'Copy code',exact:true})).toBeVisible();
  await expect(page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'})).toContainText('Completed');
  const evidence=await page.locator('.tool-card.success small').first().textContent();
  await expect(page.locator('.message.assistant')).toContainText(evidence!.replace('Evidence ',''));
  await page.reload();
  await expect(page.locator('.message.assistant')).toContainText('No vulnerability is verified');
  await expect(page.locator('.conversation-progress')).not.toHaveCount(0);
});

test('assistant stays visible when session snapshots fail during streaming',async({page})=>{
  await page.route('**/api/sessions/*',async route=>{
    const request=route.request();
    if(request.method()==='GET' && /^\/api\/sessions\/[^/]+$/.test(new URL(request.url()).pathname)){
      await route.fulfill({status:503,json:{error:{message:'Fixture snapshot temporarily unavailable'}}});
    }else await route.continue();
  });
  await page.getByLabel('Message',{exact:true}).fill('Hello without tools');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('Fixture model answer');
  await expect(page.locator('.message.user')).toContainText('Hello without tools');
  await expect(page.getByRole('heading',{name:'READY // WAITING FOR INPUT'})).toHaveCount(0);
});

test('streaming respects a reader who scrolls upward and follows again at the bottom',async({page})=>{
  await page.setViewportSize({width:1440,height:600});
  await page.getByLabel('Message',{exact:true}).fill('Context '.repeat(1000));
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'})).toContainText('Completed');
  const transcript=page.locator('.transcript');
  await transcript.evaluate(el=>{el.scrollTop=0;el.dispatchEvent(new Event('scroll'));});
  await page.getByLabel('Message',{exact:true}).fill('Hello again');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toHaveCount(2);
  await expect(page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'})).toContainText('Completed');
  expect(await transcript.evaluate(el=>el.scrollTop)).toBeLessThan(80);
  await transcript.evaluate(el=>{el.scrollTop=el.scrollHeight;el.dispatchEvent(new Event('scroll'));});
  await page.getByLabel('Message',{exact:true}).fill('One more greeting');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toHaveCount(3);
  await expect(page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'})).toContainText('Completed');
  await expect.poll(()=>transcript.evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)).toBeLessThan(80);
});

test('Stop during assistant tokens preserves the partial response after reload',async({page})=>{
  await page.setViewportSize({width:1440,height:900});
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await page.getByRole('button',{name:'Scope',exact:true}).click();
  await page.getByLabel('Exact IPs, CIDRs or hostnames').fill('127.0.0.1');
  await page.getByLabel('I am authorized').check();
  await page.getByRole('button',{name:'Save authorization'}).click();
  await page.getByLabel('Message',{exact:true}).fill('Perform an authorized lab inspection and explain the evidence');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('Inspected the authorized');
  await expect(page.locator('.message.assistant .stream-cursor')).toBeVisible();
  await page.getByRole('button',{name:'STOP',exact:true}).click();
  await expect(page.locator('.message.assistant')).toContainText('Stopped by user');
  await expect(page.locator('.message.assistant')).toContainText('Inspected the authorized');
  await expect(page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'})).toContainText('Cancelled');
  await page.reload();
  await expect(page.locator('.message.assistant')).toContainText('Inspected the authorized');
  await expect(page.locator('.message.assistant')).toContainText('Stopped by user');
});

test('live updates reconnect after a transport interruption', async ({ page }) => {
  let resumeStream = false;
  await page.route('**/api/sessions/*/events?*', route => resumeStream ? route.continue() : route.abort('connectionreset'));
  await page.reload();
  await expect(page.getByText('Live updates disconnected.', { exact: false })).toBeVisible();
  resumeStream = true;
  await expect(page.getByText('Live updates disconnected.', { exact: false })).toBeHidden();
  await page.getByLabel('Message', { exact: true }).fill('Hello after stream recovery');
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  await expect(page.locator('.message.assistant').last()).toBeVisible();
  await expect(page.locator('.pane-title').filter({ hasText: 'TERMINAL / CHAT' })).toContainText('Completed');
});

test('rejected stream credentials return the browser to pairing without repeated requests', async ({ page }) => {
  await page.goto('/api/health');
  let rejected = 0;
  await page.route('**/api/sessions/*/events?*', async route => {
    rejected++;
    await route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED', message: 'Pair this tab' } } });
  });
  await page.goto('/');
  await expect(page.getByText('Open the one-use pairing link', { exact: false })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Pairing expired');
  await expect.poll(() => page.evaluate(() => sessionStorage.getItem('blackbox_token'))).toBeNull();
  expect(rejected).toBe(1);
});

test('an outdated token at startup returns the browser to pairing', async ({ page }) => {
  await page.route('**/api/config', route => route.fulfill({
    status: 401, json: { error: { code: 'AUTH_REQUIRED', message: 'Pair this tab' } },
  }));
  await page.reload();
  await expect(page.getByText('Open the one-use pairing link', { exact: false })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Pairing expired');
});

test('a restart link completes pairing before restoring the saved session', async ({ page }) => {
  const bearer = await page.evaluate(() => sessionStorage.getItem('blackbox_token'));
  const selected = await page.locator('.session-row.active').textContent();
  let paired = false;
  let premature = 0;
  let resumePair: () => void = () => {};
  const pairingGate = new Promise<void>(resolve => { resumePair = resolve; });
  await page.route('**/api/config', async route => {
    if (!paired) {
      premature++;
      return route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } });
    }
    return route.continue();
  });
  await page.route('**/api/pair', async route => {
    await pairingGate;
    paired = true;
    expect(route.request().headers()).not.toHaveProperty('authorization');
    await route.fulfill({ json: { token: bearer } });
  });
  try {
    await page.goto('/api/health');
    await page.goto('/#pair=fixture-restart-code');
    await expect(page.getByText('Open the one-use pairing link', { exact: false })).toBeVisible();
  } finally {
    resumePair();
  }
  await page.getByRole('button', {name: 'Session tools', exact: true}).click();
  await expect(page.getByRole('button', { name: 'Defensive assessment', exact: true })).toBeEnabled();
  await expect(page.locator('.session-row.active')).toHaveText(selected ?? '');
  expect(premature).toBe(0);
});

test('a model answer without the required action stays incomplete after reload', async ({ page }) => {
  await page.getByLabel('Message', { exact: true }).fill('List the files in the workspace');
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  const terminal = page.locator('.pane-title').filter({ hasText: 'TERMINAL / CHAT' });
  await expect(terminal).toContainText('Checkpoint saved');
  await expect(page.locator('.message.assistant').last()).toContainText('observed matching executions: 0');
  await expect(page.locator('.tool-card')).toHaveCount(0);
  await expect(page.locator('.log-entry').filter({ hasText: 'objective criteria' })).toContainText('workspace.list');
  await page.reload();
  await expect(terminal).toContainText('Checkpoint saved');
  await expect(page.locator('.message.assistant').last()).toContainText('observed matching executions: 0');
});

async function requestRetry(page: import('@playwright/test').Page) {
  await page.getByRole('button', { name: 'Session tools', exact: true }).click();
  await page.getByRole('button', { name: 'Retry last message' }).click();
}

for (const navigate of [false, true]) {
  test('synthetic retry rejection ' + (navigate ? 'after navigation stays isolated' : 'appears in the current session'), async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    if (navigate) {
      await input.fill('other draft');
      await page.getByRole('button', { name: '+ New session' }).click();
      await expect(input).toHaveValue('');
    }
    await input.fill('retry draft');
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let writes = 0;
    await page.route('**/api/sessions/*/retry', async route => {
      writes++;
      await gate;
      await route.fulfill({ status: 409, json: { detail: 'Synthetic retry rejected' } });
    });
    const response = page.waitForResponse('**/api/sessions/*/retry');
    try {
      await requestRetry(page);
      await expect.poll(() => writes).toBe(1);
      if (navigate) {
        await page.locator('.session-row:not(.active)').first().click();
        await expect(input).toHaveValue('other draft');
        await expect(input).toBeEditable({ timeout: 2000 });
        await expect(page.getByRole('button', { name: 'STOP', exact: true })).toHaveCount(0);
      }
    } finally {
      release();
    }
    await (await response).finished();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await expect(input).toBeEnabled();
    const alert = page.getByRole('alert').filter({ hasText: 'Synthetic retry rejected' });
    if (navigate) await expect(alert).toHaveCount(0);
    else await expect(alert).toBeVisible();
    await expect(input).toHaveValue(navigate ? 'other draft' : 'retry draft');
    expect(writes).toBe(1);
  });
}

for (const list of [false, true]) {
  test('synthetic retry recovers failed ' + (list ? 'list' : 'detail') + ' reads without replay', async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('unsent draft');
    let writes = 0;
    let reads = 0;
    await page.route('**/api/sessions/*/retry', route => {
      writes++;
      return route.fulfill({ json: { run_id: 'synthetic' } });
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(list ? '**/api/sessions' : '**/api/sessions/*', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      const attempt = ++reads;
      if (attempt === 2) await gate;
      return attempt <= 2 ? route.fulfill({status: 503, json: {detail: 'Synthetic read failure'}}) : route.continue();
    });
    await requestRetry(page);
    const alert = page.getByRole('alert').filter({ hasText: 'Synthetic read failure' });
    await expect(alert).toBeVisible();
    const refresh = alert.getByRole('button', {name: list ? 'Refresh session list' : 'Refresh session', exact: true});
    try {
      await refresh.press('Enter');
      await expect.poll(() => reads).toBe(2);
      await refresh.evaluate(button => (button as HTMLButtonElement).click());
      await expect(refresh).toBeDisabled({ timeout: 1500 });
      await expect(input).toBeFocused();
    } finally {
      release();
    }
    await expect(refresh).toBeEnabled();
    expect(reads).toBe(2);
    await refresh.press('Enter');
    await expect(alert).toHaveCount(0);
    await expect(input).toHaveValue('unsent draft');
    await expect(input).toBeFocused();
    expect(reads).toBe(3);
    expect(writes).toBe(1);
  });
}

test('synthetic retry treats invalid receipts as uncertain delivery without replay', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep this draft');
  const receipts = [{}, { run_id: '  ' }, { run_id: 42 }];
  let writes = 0;
  let reads = 0;
  await page.route('**/api/sessions/*/retry', route =>
    route.fulfill({ json: receipts[writes++] }));
  await page.route('**/api/sessions/*', route => {
    if (route.request().method() === 'GET') reads++;
    return route.continue();
  });
  for (let i = 1; i <= receipts.length; i++) {
    await requestRetry(page);
    const alert = page.getByRole('alert').filter({ hasText: 'Delivery is uncertain' });
    await expect(alert).toContainText('POST /api/sessions/:session/retry');
    await expect(input).toBeEditable();
    await expect(input).toHaveValue('keep this draft');
    expect(writes).toBe(i);
    expect(reads).toBe(0);
    await alert.getByRole('button', { name: 'Dismiss error' }).click();
  }
});

test('synthetic retry pairing expiry takes precedence over server errors', async ({ page }) => {
  let writes = 0;
  await page.route('**/api/sessions/*/retry', route => {
    writes++;
    return route.fulfill({ status: 401, json: { detail: 'Synthetic response detail' } });
  });
  await requestRetry(page);
  await expect(page.getByRole('alert')).toContainText('Pairing expired');
  await expect(page.getByText('Synthetic response detail', { exact: false })).toHaveCount(0);
  await expect(page.getByLabel('Message', { exact: true })).toHaveCount(0);
  expect(writes).toBe(1);
});

test('synthetic stop locks while pending and recovers with a read only', async ({ page }) => {
  const stop = page.getByRole('button', { name: 'STOP', exact: true });
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('preserved draft');
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), status: 'running' } });
  }, { times: 1 });
  await page.locator('.session-row.active').click();
  await expect(stop).toBeVisible();
  let writes = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/cancel', async route => {
    writes++;
    await gate;
    await route.fulfill({ json: { status: 'idle' } });
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({ status: 503, json: { detail: 'Synthetic stop read failure' } }), { times: 1 });
  try {
    await stop.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect.poll(() => writes).toBe(1);
    await expect(stop).toBeDisabled({ timeout: 1500 });
    await stop.evaluate(button => (button as HTMLButtonElement).click());
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Synthetic stop read failure');
  await page.getByRole('button', { name: 'Refresh session', exact: true }).click();
  await expect(stop).toHaveCount(0);
  await expect(input).toBeEditable();
  await expect(input).toHaveValue('preserved draft');
  expect(writes).toBe(1);
});

test('synthetic stop rejection unlocks only the originating session', async ({ page }) => {
  const rows = page.locator('.session-row');
  const stop = page.getByRole('button', { name: 'STOP', exact: true });
  const count = await rows.count();
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(rows).toHaveCount(count + 1);
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), status: 'running' } });
  });
  await rows.first().click();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/cancel', async route => {
    await gate;
    await route.fulfill({ status: 409, json: { detail: 'Synthetic cancellation rejected' } });
  });
  const response = page.waitForResponse('**/api/sessions/*/cancel');
  try {
    await stop.click();
    await expect(stop).toBeDisabled();
    await rows.nth(1).click();
    await expect(stop).toBeEnabled();
    await rows.first().click();
    await expect(stop).toBeDisabled();
    await rows.nth(1).click();
    await expect(stop).toBeEnabled();
  } finally {
    release();
  }
  await (await response).finished();
  await rows.first().click();
  await expect(rows.first()).toHaveClass(/active/);
  await expect(stop).toBeEnabled();
  await expect(page.getByText(/Synthetic cancellation rejected/)).toHaveCount(0);
  await stop.click();
  await expect(page.getByRole('alert')).toContainText('Synthetic cancellation rejected');
  await expect(stop).toBeEnabled();
});

for (const status of [200, 409]) {
  test('expired stop cannot affect re-paired controls ' + status, async ({ page }) => {
    const stop = page.getByRole('button', { name: 'STOP', exact: true });
    const active = page.locator('.session-row.active');
    let reads = 0;
    await page.route('**/api/sessions/*', async route => {
      reads++;
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), status: 'running' } });
    });
    await active.click();
    await expect(stop).toBeEnabled();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let writes = 0;
    await page.route('**/api/sessions/*/cancel', async route => {
      writes++;
      await held;
      await route.fulfill({ status, json: status === 200
        ? { status: 'idle' } : { detail: 'Expired stop rejection' } });
    });
    const settled = page.waitForResponse('**/api/sessions/*/cancel');
    try {
      await stop.click();
      await expect.poll(() => writes).toBe(1);
      await page.route('**/api/sessions/*', route =>
        route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
      await active.click();
      await rePairFixture(page);
      await expect(stop).toBeEnabled({ timeout: 2000 });
    } finally {
      release();
    }
    await (await settled).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(stop).toBeEnabled();
    await expect(page.getByText('Expired stop rejection', { exact: false })).toHaveCount(0);
    expect({ reads, writes }).toEqual({ reads: 2, writes: 1 });
  });
}

for (const status of [200, 409]) {
  test('expired retry leaves a newer send locked ' + status, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    let releaseRetry!: () => void;
    let releaseSend!: () => void;
    const retryGate = new Promise<void>(resolve => { releaseRetry = resolve; });
    const sendGate = new Promise<void>(resolve => { releaseSend = resolve; });
    let retries = 0;
    let sends = 0;
    await page.route('**/api/sessions/*/retry', async route => {
      retries++;
      await retryGate;
      await route.fulfill({ status, json: status === 200
        ? { run_id: 'expired' } : { detail: 'Expired retry rejection' } });
    });
    await page.route('**/api/sessions/*/messages', async route => {
      sends++;
      await sendGate;
      await route.fulfill({ status: 409, json: { detail: 'Current rejection' } });
    });
    const settled = page.waitForResponse('**/api/sessions/*/retry');
    try {
      await requestRetry(page);
      await expect.poll(() => retries).toBe(1);
      await page.route('**/api/sessions/*', route =>
        route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
      await page.locator('.session-row.active').click();
      await rePairFixture(page);
      await input.fill('new draft', { timeout: 3000 });
      await page.getByRole('button', { name: 'RUN', exact: true }).click();
      await expect.poll(() => sends).toBe(1);
      releaseRetry();
      await (await settled).finished();
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await expect(input).toBeDisabled();
      await expect(page.getByRole('alert')).toHaveCount(0);
    } finally {
      releaseRetry();
      releaseSend();
    }
    await expect(page.getByRole('alert')).toContainText('Current rejection');
    await expect(input).toBeEditable();
    await expect(input).toHaveValue('new draft');
    expect({ retries, sends }).toEqual({ retries: 1, sends: 1 });
  });
}
