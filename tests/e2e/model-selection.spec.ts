import {test,expect,rePairFixture} from './helpers';

for (const [kind, alternatives] of [
  ['valid', ['fixture:4b']], ['string', 'fixture:4b'], ['mixed', ['fixture:4b', {}]],
] as const) {
test('restored missing model stays selected with ' + kind + ' alternatives',async({page})=>{
  await page.route('**/api/sessions/*',async route=>{
    const response=await route.fetch();
    if(route.request().method()!=='GET')return route.fulfill({response});
    const value=await response.json();
    if(value.model){
      value.model='namespace/removed:4b';
      value.model_availability={status:'missing',message:'Saved model namespace/removed:4b is unavailable. Select an installed alternative explicitly.',alternatives};
      value.messages=[{
        id:'history-only', role:'user', content:'Saved transcript entry',
        created_at:Date.now()/1000, attachment_ids:[], metadata:{},
      }];
    }
    return route.fulfill({json:value});
  });
  await page.reload();
  await expect(page.getByLabel('Model',{exact:true})).toHaveValue('namespace/removed:4b');
  const banner = page.locator('.banner').filter({hasText:'Saved model namespace/removed:4b'});
  await expect(banner.getByRole('button',{name:'Refresh models'})).toBeVisible();
  if (kind === 'valid') await expect(banner).toContainText('Installed alternatives: fixture:4b');
  else await expect(banner).not.toContainText('Installed alternatives:');
  await expect(page.getByLabel('Model',{exact:true}).locator('option')).toHaveText(['namespace/removed:4b','fixture:4b']);
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings'});
  await dialog.getByLabel('Subtle header texture').check();
  await dialog.getByRole('button',{name:'Save settings'}).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('Model',{exact:true})).toHaveValue('namespace/removed:4b');

  await page.getByLabel('Model',{exact:true}).selectOption('fixture:4b');
  await expect(page.getByText('Saved model namespace/removed:4b',{exact:false})).toBeHidden();
  await expect(page.getByText('Saved transcript entry',{exact:true})).toBeVisible();
});
}

test('restored session recovers model availability without a reload',async({page})=>{
  let offline=true;
  await page.route('**/api/preflight',async route=>{
    const response=await route.fetch();
    if(!offline)return route.fulfill({response});
    const value=await response.json();
    value.ollama={connected:false,message:'Ollama connection refused'};
    return route.fulfill({json:value});
  });
  await page.route('**/api/sessions/*',async route=>{
    const response=await route.fetch();
    if(!offline||route.request().method()!=='GET')return route.fulfill({response});
    const value=await response.json();
    value.model_availability={status:'unknown',message:'Could not verify the saved model while Ollama is offline.',alternatives:[]};
    return route.fulfill({json:value});
  });

  await page.reload();
  const model=page.getByLabel('Model',{exact:true});
  const status=page.locator('.scope-strip');
  await expect(model).toHaveValue('fixture:4b');
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await expect(status).toContainText('Model availability unknown');
  await expect(page.getByText('Could not verify the saved model while Ollama is offline.')).toBeVisible();

  const composer=page.getByLabel('Message',{exact:true});
  await composer.fill('Draft survives reconnect');
  offline=false;
  await page.getByRole('button',{name:'Retry connection'}).click();
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await expect(status).toContainText('Vision verified');
  await expect(page.getByText('Could not verify the saved model while Ollama is offline.')).toBeHidden();
  await expect(model).toHaveValue('fixture:4b');
  await expect(composer).toHaveValue('Draft survives reconnect');
});

test('a saved model becomes selectable when it appears in the Ollama catalog', async ({ page }) => {
  let installed = false;
  await page.route('**/api/models', async route => {
    const response = await route.fetch();
    await route.fulfill(installed ? { response } : { json: [] });
  });
  await page.reload();
  const model = page.getByLabel('Model', { exact: true });
  const composer = page.getByLabel('Message', { exact: true });
  const metadata = page.getByRole('button', {name: 'Terminal / Chat', exact: true});
  const missing = page.getByText('Model not installed', { exact: false });

  await expect(model.locator('option:disabled')).toHaveText('fixture:4b');
  await expect(model).toHaveValue('fixture:4b');
  await composer.fill('Draft survives model installation');
  await metadata.click();
  await expect(missing).toBeVisible();
  installed = true;
  // Catalog refresh runs at five-second intervals. Keep the disclosure open
  // so disappearance of the warning measures recovery, not outside focus.
  await expect(model.locator('option:enabled')).toHaveText('fixture:4b', {timeout: 12000});
  await expect(missing).toBeHidden();
  await expect(composer).toHaveValue('Draft survives model installation');
});

for (const navigate of [false, true]) {
  test('pending model change ' + (navigate ? 'keeps late failure out of the new session' : 'blocks submission and supports retry'), async ({page}) => {
    await page.route('**/api/models', async route => {
      const response = await route.fetch();
      const models = await response.json();
      await route.fulfill({ json: [...models, { ...models[0], name: 'alternate:4b' }] });
    });
    await page.reload();
    const model = page.getByLabel('Model', {exact:true});
    const input = page.getByLabel('Message', {exact:true});
    const run = page.getByRole('button', {name:'RUN', exact:true});
    await input.fill('original draft');
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let patches = 0;
    let sends = 0;
    await page.route('**/api/sessions/*/messages', route => {
      sends++;
      return route.fulfill({status: 409, json: {detail: 'unexpected send'}});
    });
    await page.route('**/api/sessions/*', async route => {
      if (route.request().method() !== 'PATCH') return route.continue();
      if (++patches === 1) {
        await pending;
        return route.fulfill({ status: 409, json: { detail: 'Fixture model rejected' } });
      }
      const id = new URL(route.request().url()).pathname.split('/').pop();
      return route.fulfill({ json: { id, model: 'alternate:4b' } });
    });
    const rejected = page.waitForResponse(response => response.request().method() === 'PATCH');
    await model.selectOption('alternate:4b');
    try {
      await expect.poll(() => patches).toBe(1);
      if (navigate) {
        await page.getByRole('button', {name:'+ New session'}).click();
        await expect(input).toHaveValue('');
        await expect(model).toBeEnabled();
        await input.fill('other draft');
        await expect(run).toBeEnabled();
      } else {
        await input.fill('edited draft');
        await input.press('Enter');
        await expect(model).toBeDisabled();
        await expect(run).toBeDisabled();
        await page.getByRole('button', {name:'Session tools', exact:true}).click();
        await expect(page.getByRole('button', {name:'Retry last message'})).toBeDisabled();
        await page.keyboard.press('Escape');
        expect(sends).toBe(0);
      }
    } finally {
      release();
    }
    await (await rejected).finished();
    const warning = page.getByRole('alert').filter({hasText:'Fixture model rejected'});
    if (navigate) {
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await expect(warning).toHaveCount(0);
      await expect(input).toHaveValue('other draft');
    } else {
      await expect(warning).toBeVisible();
      await expect(model).toHaveValue('fixture:4b');
      await expect(input).toHaveValue('edited draft');
      await model.selectOption('alternate:4b');
      await expect.poll(() => patches).toBe(2);
      await expect(model).toBeEnabled();
      await expect(model).toHaveValue('alternate:4b');
      await expect(warning).toHaveCount(0);
      await expect(run).toBeEnabled();
    }
    expect(sends).toBe(0);
  });
}

test('unconfirmed model changes preserve the draft and never repeat a write', async ({ page }) => {
  await page.route('**/api/models', async route => {
    const models = await (await route.fetch()).json();
    await route.fulfill({ json: [...models, { ...models[0], name: 'alternate:4b' }] });
  });
  await page.reload();
  const input = page.getByLabel('Message', { exact: true });
  const model = page.getByLabel('Model', { exact: true });
  await input.fill('unsent');
  let writes = 0;
  await page.route('**/api/sessions/*', async route => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const id = new URL(route.request().url()).pathname.split('/').pop();
    const replies = [{}, { id: 'other', model: 'alternate:4b' }, { id, model: 'different' }, { id, model: 'alternate:4b' }];
    await route.fulfill({ json: replies[writes++] });
  });
  const warning = page.getByRole('alert').filter({ hasText: 'Could not confirm the model change' });
  for (let attempt = 1; attempt <= 3; attempt++) {
    await model.selectOption('alternate:4b');
    await expect(warning).toBeVisible();
    await expect(model).toHaveValue('fixture:4b');
    await expect(input).toHaveValue('unsent');
    expect(writes).toBe(attempt);
    if (attempt === 1) {
      const reopen = page.locator('.session-row.active');
      await page.route('**/api/sessions/*', route => route.fulfill({
        status: 503, json: { detail: 'Fixture refresh failed' },
      }), { times: 1 });
      await reopen.click();
      await expect(page.getByText('Fixture refresh failed', { exact: false })).toBeVisible();
      await expect(warning).toBeVisible();
      await reopen.click();
      await expect(page.getByText('Fixture refresh failed', { exact: false })).toHaveCount(0);
      await expect(warning).toHaveCount(0);
      await expect(input).toHaveValue('unsent');
      expect(writes).toBe(1);
    } else {
      const dismiss = page.getByRole('button', { name: 'Dismiss model error' });
      if (attempt === 2) {
        await dismiss.press('Enter');
        await expect(model).toBeFocused();
      } else {
        await dismiss.click();
        await expect(model).not.toBeFocused();
      }
      await expect(warning).toHaveCount(0);
      await expect(input).toHaveValue('unsent');
      expect(writes).toBe(attempt);
    }
  }
  await model.selectOption('alternate:4b');
  await expect.poll(() => writes).toBe(4);
  await expect(model).toBeEnabled();
  await expect(model).toHaveValue('alternate:4b');
  await expect(warning).toHaveCount(0);
});

for (const status of [200, 409]) {
  test('expired model request cannot affect re-pairing ' + status, async ({ page }) => {
    await page.route('**/api/models', async route => {
      const response = await route.fetch();
      const models = await response.json();
      await route.fulfill({ json: [...models, { ...models[0], name: 'alternate:4b' }] });
    });
    await page.reload();
    const model = page.getByLabel('Model', { exact: true });
    await expect(model).toHaveValue('fixture:4b');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let patches = 0;
    let expire = true;
    await page.route('**/api/sessions/*', async route => {
      if (route.request().method() === 'PATCH') {
        patches++;
        const id = new URL(route.request().url()).pathname.split('/').pop();
        await held;
        return route.fulfill({ status, json: status === 200
          ? { id, model: 'alternate:4b' } : { detail: 'Old model failure' } });
      }
      if (!expire) return route.continue();
      expire = false;
      return route.fulfill({ status: 401, json: { detail: 'Pair again' } });
    });
    const settled = page.waitForResponse(r => r.request().method() === 'PATCH');
    try {
      await model.selectOption('alternate:4b');
      await expect.poll(() => patches).toBe(1);
      await page.locator('.session-row.active').click();
      await rePairFixture(page);
      await expect(model).toBeEnabled({ timeout: 2000 });
    } finally {
      release();
    }
    await (await settled).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(model).toHaveValue('fixture:4b');
    await expect(page.getByText('Old model failure', { exact: false })).toHaveCount(0);
    expect(patches).toBe(1);
  });
}

for (const recovery of ['manual', 're-pair']) {
  test('late automatic catalog cannot undo ' + recovery + ' recovery', async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let reads = 0;
    await page.route('**/api/models', async route => {
      const attempt = ++reads;
      if (attempt > 2) return route.continue();
      if (attempt === 2) await held;
      await route.fulfill({ json: [], headers: { 'x-fixture-read': String(attempt) } });
    });
    await page.reload();
    const input = page.getByLabel('Message', { exact: true });
    const installed = page.getByLabel('Model', { exact: true }).locator('option:enabled');
    await input.fill('keep editing');
    const late = page.waitForResponse(r => r.headers()['x-fixture-read'] === '2');
    try {
      await expect.poll(() => reads, { timeout: 10000 }).toBe(2);
      if (recovery === 'manual') {
        await page.getByRole('button', { name: 'Retry connection' }).click();
      } else {
        await page.route('**/api/sessions/*', route =>
          route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
        await page.locator('.session-row.active').click();
        await rePairFixture(page);
      }
      await expect(installed).toHaveText('fixture:4b');
    } finally {
      release();
    }
    await (await late).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(installed).toHaveText('fixture:4b', { timeout: 1000 });
    await expect(input).toHaveValue('keep editing');
    expect(reads).toBe(3);
  });
}

for (const label of ['Retry connection', 'Refresh models']) {
  test('manual catalog recovery blocks duplicate ' + label, async ({ page }) => {
    let preflights = 0;
    let catalogs = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/preflight', async route => {
      const response = await route.fetch();
      const value = await response.json();
      if (++preflights > 1) value.conversation_protocol = 0;
      await route.fulfill({ json: value });
    });
    await page.route('**/api/models', async route => {
      if (++catalogs === 1) return route.fulfill({ json: label === 'Retry connection' ? [] : [{ name: 'other' }] });
      await held;
      await route.continue();
    });
    await page.route('**/api/sessions/*', async route => {
      const response = await route.fetch();
      const value = await response.json();
      value.model_availability = { status: 'missing', message: 'Fixture unavailable', alternatives: [] };
      await route.fulfill({ json: value });
    });
    await page.reload();
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('keep this draft');
    const button = page.getByRole('button', { name: label, exact: true });
    try {
      await button.press('Enter', { timeout: 3000 });
      await expect.poll(() => catalogs).toBe(2);
      await expect(button).toBeFocused();
      await expect(button).toHaveCSS('cursor', 'not-allowed');
      await button.evaluate(node => (node as HTMLButtonElement).click());
      await expect(button).toBeDisabled({ timeout: 1500 });
      await expect(page.getByText(/running backend lacks/)).toBeVisible({ timeout: 1500 });
    } finally {
      release();
    }
    await expect(button).toHaveCount(0);
    await expect(page.getByLabel('Model', { exact: true })).toBeFocused();
    await expect(page.getByLabel('Model', { exact: true }).locator('option:enabled')).toHaveText('fixture:4b');
    await expect(input).toHaveValue('keep this draft');
    expect({ preflights, catalogs }).toEqual({ preflights: 2, catalogs: 2 });
  });
}

test('startup waits for preflight before offering connection recovery', async ({ page }) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route('**/api/preflight', async route => {
    if (++reads > 1) return route.continue();
    const response = await route.fetch();
    const value = await response.json();
    value.ollama = { connected: false, message: 'Fixture offline' };
    await held;
    await route.fulfill({ json: value });
  });
  const retry = page.getByRole('button', { name: 'Retry connection' });
  try {
    await page.reload();
    await expect.poll(() => reads).toBe(1);
    await expect(page.getByText('Checking model availability…')).toBeVisible();
    await expect(page.locator('.connection')).toHaveText('CHECKING OLLAMA…');
    await expect(retry).toHaveCount(0);
  } finally {
    release();
  }
  await expect(retry).toBeVisible();
  await expect(page.locator('.session-row.active')).toHaveCount(1);
  await expect(page.locator('.connection')).toHaveText('OLLAMA UNAVAILABLE');
  await expect(page.locator('.transcript')).toContainText('ollama serve');
  await expect(page.locator('.transcript')).not.toContainText('ollama pull');
  await retry.click();
  await expect(page.locator('.connection')).toHaveText('OLLAMA CONNECTED');
  await expect(retry).toHaveCount(0);
  await expect(page.getByLabel('Model', { exact: true }).locator('option:enabled')).toHaveText('fixture:4b');
  expect(reads).toBe(2);
});

for (const [kind, invalid] of [
  ['long name', [{ name: 'x'.repeat(161) }]], ['control character', [{ name: 'bad\nname' }]],
  ['non-array', {}], ['null row', [null]], ['blank name', [{ name: '   ' }]],
] as const) {
  test('invalid catalog recovers from ' + kind, async ({ page }) => {
    let reads = 0;
    let writes = 0;
    page.on('request', request => {
      if (request.method() === 'PATCH') writes++;
    });
    await page.route('**/api/models', route => ++reads <= 2
      ? route.fulfill({ json: invalid }) : route.continue());
    await page.reload();
    const model = page.getByLabel('Model', { exact: true });
    const input = page.getByLabel('Message', { exact: true });
    const retry = page.getByRole('button', { name: 'Retry connection' });
    await expect(retry).toBeVisible({ timeout: 2500 });
    await expect(model).toHaveValue('fixture:4b');
    await input.fill('preserved draft');
    await retry.click();
    await expect.poll(() => reads).toBe(2);
    await expect(retry).toBeEnabled();
    await expect(page.locator('.banner').filter({hasText:'Could not verify the model list'})).toHaveCount(1);
    await expect(page.locator('.connection')).toContainText('MODEL LIST UNAVAILABLE');
    await expect(page.locator('.transcript')).not.toContainText('ollama serve');
    await expect(model.locator('option:enabled')).toHaveCount(0);
    await expect(model).toHaveValue('fixture:4b');
    await retry.click();
    await expect(model.locator('option:enabled')).toHaveText('fixture:4b');
    await expect(input).toHaveValue('preserved draft');
    await expect(retry).toHaveCount(0);
    expect(writes).toBe(0);
  });
}

for (const reason of ['offline', 'invalid catalog', 'empty catalog']) {
  test('Enter respects disabled RUN when ' + reason, async ({ page }) => {
    let blocked = true;
    let posts = 0;
    if (reason === 'offline') {
      await page.route('**/api/preflight', route => blocked
        ? route.fulfill({ json: { conversation_protocol: 1, ollama: { connected: false, message: 'Offline' } } })
        : route.continue());
    } else {
      await page.route('**/api/models', route => blocked ? route.fulfill({ json: reason === 'empty catalog' ? [] : {} }) : route.continue());
    }
    await page.route('**/api/sessions/*/messages', route => {
      posts++;
      return route.fulfill({ status: 409, json: { detail: 'Fixture rejection' } });
    });
    await page.reload();
    const input = page.getByLabel('Message', { exact: true });
    const run = page.getByRole('button', { name: 'RUN', exact: true });
    if (reason === 'empty catalog') {
      const banner = page.locator('.banner').filter({hasText: 'No models are installed'});
      await expect(banner).toContainText('ollama pull');
      await expect(banner).not.toContainText('ollama serve');
    }
    await input.fill('unsent');
    await expect(run).toBeDisabled();
    await input.press('Enter');
    await input.press('Shift+Enter');
    await expect(input).toHaveValue('unsent\n');
    blocked = false;
    await page.getByRole('button', { name: 'Retry connection' }).click();
    await expect(run).toBeEnabled();
    expect(posts).toBe(0);
    await input.press('Enter');
    await expect(page.getByRole('alert')).toContainText('Fixture rejection');
    expect(posts).toBe(1);
  });
}

for (const [kind, invalid] of [
  ['null', null], ['missing service', { conversation_protocol: 1 }],
  ['string flag', { conversation_protocol: 1, ollama: { connected: 'false', message: 'Connected' } }],
] as const) {
  test('invalid preflight recovers from ' + kind, async ({ page }) => {
    let available = false;
    let catalogs = 0;
    let posts = 0;
    await page.route('**/api/preflight', route => available ? route.continue()
      : route.fulfill({ contentType: 'application/json', body: JSON.stringify(invalid) }));
    await page.route('**/api/models', route => {
      catalogs++;
      return route.continue();
    });
    await page.route('**/api/sessions/*/messages', route => {
      posts++;
      return route.abort();
    });
    await page.reload();
    const input = page.getByLabel('Message', { exact: true });
    const retry = page.getByRole('button', { name: 'Retry connection' });
    const run = page.getByRole('button', { name: 'RUN', exact: true });
    await expect(retry).toBeVisible({ timeout: 2500 });
    await expect(page.locator('.transcript')).toContainText('Could not verify the Ollama connection');
    await input.fill('keep offline');
    await expect(run).toBeDisabled();
    await input.press('Enter');
    expect(catalogs).toBe(0);
    available = true;
    await retry.click();
    await expect(run).toBeEnabled();
    await expect(input).toHaveValue('keep offline');
    expect({ catalogs, posts }).toEqual({ catalogs: 1, posts: 0 });
  });
}

for (const kind of ['invalid fields', 'mixed notices', 'valid fields']) {
  test('preflight metadata renders safely with ' + kind, async ({ page }) => {
    const invalid = kind === 'invalid fields';
    const mixed = kind === 'mixed notices';
    await page.route('**/api/preflight', async route => {
      const response = await route.fetch();
      const value = await response.json();
      value.dependencies = { messages: invalid ? 'wrong shape'
        : mixed ? [null, ' ', {}, 'Fixture notice'] : ['Fixture notice'] };
      value.release = { version: invalid ? {} : '1.2.3', commit: mixed ? 42 : '0123456789abcdef' };
      await route.fulfill({ json: value });
    });
    await page.reload();
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('keep editing');
    await page.getByRole('button', { name: 'Terminal / Chat', exact: true }).click();
    const metadata = page.getByRole('region', { name: 'Terminal metadata' });
    await expect(metadata).toBeVisible({ timeout: 2000 });
    const notices = metadata.locator('summary');
    if (invalid) await expect(notices).toHaveCount(0);
    else {
      await expect(notices).toContainText('1 unavailable', { timeout: 1500 });
      await notices.click();
      await expect(metadata).toContainText('Fixture notice');
    }
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog).toBeVisible({ timeout: 2000 });
    const release = dialog.getByLabel('Running release');
    if (invalid) await expect(release).toHaveCount(0);
    else await expect(release).toContainText(mixed ? 'Unstamped build' : '0123456789ab');
    await page.keyboard.press('Escape');
    await expect(input).toHaveValue('keep editing');
  });
}

for (const vision of ['false', false, true]) {
  test('image submission requires verified vision ' + typeof vision + ' ' + vision, async ({ page }) => {
    let posts = 0;
    await page.route('**/api/models', route => route.fulfill({
      json: [{ name: 'fixture:4b', vision, vision_advertised: true }],
    }));
    await page.route('**/api/sessions/*/messages', route => {
      posts++;
      return route.fulfill({ status: 409, json: { detail: 'Intercepted fixture' } });
    });
    await page.reload();
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('private draft');
    await page.locator('input[type=file]').setInputFiles({
      name: 'pixel.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
    });
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    expect(posts).toBe(vision === true ? 1 : 0);
    await expect(input).toHaveValue('private draft');
    await expect(page.getByAltText('Preview pixel.png')).toBeVisible();
    await page.getByRole('button', { name: 'Terminal / Chat', exact: true }).click();
    await expect(page.locator('.scope-strip')).toContainText(vision === true ? 'Vision verified' : 'Vision unprobed');
  });
}

test('vision fallback offers only verified models', async ({ page }) => {
  await page.route('**/api/models', route => route.fulfill({ json: [
    { name: 'fixture:4b', vision: 'false' },
    { name: 'other', vision: false },
    { name: 'verified', vision: true },
  ] }));
  await page.reload();
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('fixture:4b');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const options = page.getByLabel('Vision fallback model').locator('option');
  await expect(options).toHaveCount(2);
  await expect(options.first()).toHaveAttribute('value', '');
  await expect(options.last()).toHaveAttribute('value', 'verified');
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Model', { exact: true })).toHaveValue('fixture:4b');
});

test('conflicting duplicate models block image submission until catalog recovery', async ({ page }) => {
  let duplicate = true;
  let posts = 0;
  await page.route('**/api/models', route => route.fulfill({ json: [
    { name: 'fixture:4b', vision: true },
    { name: duplicate ? 'fixture:4b' : 'Fixture:4b', vision: false },
  ] }));
  await page.route('**/api/sessions/*/messages', route => {
    posts++;
    return route.abort();
  });
  await page.reload();
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep draft');
  await page.locator('input[type=file]').setInputFiles({
    name: 'pixel.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
  });
  await input.press('Enter');
  const run = page.getByRole('button', { name: 'RUN', exact: true });
  await expect(run).toBeDisabled({ timeout: 1500 });
  duplicate = false;
  await page.getByRole('button', { name: 'Retry connection' }).click({ timeout: 2000 });
  await expect(run).toBeEnabled();
  const model = page.getByLabel('Model', { exact: true });
  await expect(model.locator('option:enabled')).toHaveText(['fixture:4b', 'Fixture:4b']);
  await expect(model).toHaveValue('fixture:4b');
  await expect(input).toHaveValue('keep draft');
  await expect(page.getByAltText('Preview pixel.png')).toBeVisible();
  expect(posts).toBe(0);
});

for (const [kind, message] of [['absent', undefined], ['blank', '  '], ['object', {}]] as const) {
  test('missing model refresh survives ' + kind + ' message', async ({page}) => {
    let writes = 0;
    page.on('request', request => { if (request.method() === 'PATCH') writes++; });
    await page.route('**/api/sessions/*', async route => {
      const response = await route.fetch();
      const value = await response.json();
      if (value.model) {
        value.model = 'removed:4b';
        value.model_availability = {status: 'missing', message};
        value.messages = [{id:'saved', role:'user', content:'Saved transcript entry',
          created_at:Date.now()/1000, attachment_ids:[], metadata:{}}];
      }
      await route.fulfill({json: value});
    });
    await page.reload();
    const banner = page.getByRole('alert').filter({hasText: 'Saved model is unavailable'});
    await expect(banner).toBeVisible();
    const refreshed = page.waitForResponse('**/api/models');
    await banner.getByRole('button', {name:'Refresh models'}).click();
    await refreshed;
    await expect(page.getByText(/Saved model removed:4b is unavailable/)).toBeVisible();
    await expect(page.getByLabel('Model', {exact:true})).toHaveValue('removed:4b');
    await expect(page.getByText('Saved transcript entry', {exact:true})).toBeVisible();
    expect(writes).toBe(0);
  });
}

test('connected catalog allows immediate keyboard recovery of unknown saved status', async ({page}) => {
  let writes = 0;
  page.on('request', request => { if (request.method() === 'PATCH') writes++; });
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const value = await response.json();
    if (value.model) value.model_availability = {status: 'unknown'};
    await route.fulfill({json: value});
  });
  await page.reload();
  const composer = page.getByLabel('Message', {exact: true});
  await composer.fill('Keep draft');
  const banner = page.getByRole('alert').filter({hasText: 'Could not verify the saved model.'});
  await banner.getByRole('button', {name: 'Refresh models'}).press('Enter');
  await expect(banner).toBeHidden();
  const selector = page.getByLabel('Model', {exact: true});
  await expect(selector).toBeFocused();
  await expect(selector).toHaveValue('fixture:4b');
  await expect(composer).toHaveValue('Keep draft');
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await expect(page.locator('.scope-strip')).toContainText('Vision verified');
  expect(writes).toBe(0);
});

test('manual catalog failure clears on successful recovery without a write', async ({page}) => {
  let reads = 0;
  let writes = 0;
  page.on('request', request => { if (request.method() === 'PATCH') writes++; });
  await page.route('**/api/preflight', route => {
    reads++;
    if (reads === 1) return route.fulfill({json: {conversation_protocol: 1,
      ollama: {connected: false, message: 'Offline'}}});
    if (reads === 2) return route.abort('connectionreset');
    return route.continue();
  });
  await page.reload();
  const composer = page.getByLabel('Message', {exact:true});
  await composer.fill('Draft after a failed retry');
  const retry = page.getByRole('button', {name:'Retry connection'});
  await retry.press('Enter');
  const failure = page.getByRole('alert').filter({hasText: 'GET /api/preflight'});
  await expect(failure).toBeVisible();
  await retry.press('Enter');
  await expect(retry).toBeHidden();
  await expect(failure).toBeHidden();
  await expect(composer).toHaveValue('Draft after a failed retry');
  expect({reads, writes}).toEqual({reads:3, writes:0});
});

test('a nonempty catalog missing the saved model blocks submission until refresh', async ({page}) => {
  let writes = 0;
  page.on('request', request => {
    if (request.url().endsWith('/retry')) writes++;
    if (request.method() === 'PATCH' || request.url().endsWith('/messages') && request.method() === 'POST') writes++;
  });
  await page.route('**/api/models', route => route.fulfill({json: [{name: 'other:4b'}]}), {times: 1});
  await page.reload();
  const composer = page.getByLabel('Message', {exact: true});
  const run = page.getByRole('button', {name: 'RUN', exact: true});
  await composer.fill('wait for my saved model');
  await expect(run).toBeDisabled();
  await composer.press('Enter');
  const tools = page.getByRole('button', {name:'Session tools', exact:true});
  const retry = page.getByRole('button', {name:'Retry last message'});
  await tools.click();
  await expect(retry).toBeDisabled();
  await page.keyboard.press('Escape');
  const banner = page.getByRole('alert').filter({hasText:'Installed alternatives: other:4b'});
  await banner.getByRole('button', {name: 'Refresh models'}).click();
  await expect(run).toBeEnabled();
  await tools.click();
  await expect(retry).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Model', {exact:true})).toHaveValue('fixture:4b');
  await expect(composer).toHaveValue('wait for my saved model');
  expect(writes).toBe(0);
});

for (const outcome of ['offline', 'empty', 'moved']) {
  test('keyboard catalog replacement focus ' + outcome, async ({page}) => {
    let reads = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/preflight', async route => {
      if (++reads !== 2) return route.continue();
      await held;
      if (outcome === 'empty') return route.continue();
      return route.fulfill({json:{conversation_protocol:1, ollama:{connected:false, message:'Offline'}}});
    });
    await page.route('**/api/models', route => {
      if (reads === 1) return route.fulfill({json:[{name:'other'}]});
      if (reads === 2) return route.fulfill({json:[]});
      return route.continue();
    });
    await page.reload();
    const input = page.getByLabel('Message', {exact:true});
    await input.fill('keep my draft');
    try {
      await page.getByRole('button', {name:'Refresh models'}).press('Enter');
      await expect.poll(() => reads).toBe(2);
      if (outcome === 'moved') await input.focus();
    } finally { release(); }
    const retry = page.getByRole('button', {name:'Retry connection'});
    await expect(retry).toBeVisible();
    await expect(outcome === 'moved' ? input : retry).toBeFocused();
    await retry.press('Enter');
    await expect(page.getByLabel('Model', {exact:true})).toBeFocused();
    await expect(input).toHaveValue('keep my draft');
    expect(reads).toBe(3);
  });
}
