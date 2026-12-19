import {test, expect, rePairFixture} from './helpers';

test('SSH profile lookup reports a disconnected request and an empty result inside Settings', async ({page})=>{
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings'});
  const check=dialog.getByRole('button',{name:'Check SSH profiles'});
  let reads=0;
  await page.route('**/api/ssh-profiles', route=>{
    reads++;
    return reads===1 ? route.abort('connectionreset') : route.continue();
  });
  await check.click();
  await expect(dialog.getByRole('alert').filter({hasText:'GET /api/ssh-profiles'})).toBeVisible();
  await check.click();
  await expect(dialog.getByText('No SSH profiles configured.',{exact:true})).toBeVisible();
  expect(reads).toBe(2);
});

for (const invalid of [false, true]) {
test('a catalog refresh outage preserves the capability probe result ' + (invalid ? 'invalid list' : 'disconnected'), async ({page})=>{
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings'});
  const post='**/api/models/*/probe';
  let sent=0;
  await page.route(post, route=>{
    sent++;
    return route.continue();
  });
  if (invalid) await page.route('**/api/models', route=>route.fulfill({json:{}}));
  else await page.route('**/api/preflight',route=>route.abort('connectionreset'));
  await dialog.getByRole('button',{name:'Probe capabilities'}).click();
  await expect(dialog.getByText(/Vision verified.*Tools probe failed/)).toBeVisible();
  await expect(dialog.getByRole('alert').filter({hasText:invalid ? 'Could not verify the model list' : 'GET /api/preflight'})).toBeVisible();
  expect(sent).toBe(1);
});
}

test('probe follows a changed Settings model and distinguishes declared and requested context', async ({page})=>{
  // The second catalog entry is a UI fixture. No provider call should be made for the session's model.
  await page.route('**/api/models',async route=>{
    const response=await route.fetch();
    const models=await response.json();
    await route.fulfill({json:[...models,{name:'alternate:4b',completion_advertised:true,completion_only_advertised:true,
      thinking:false,context_max_advertised:32768,context_requested:0,context_effective:-1}]});
  });
  await page.reload();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings'});
  const probeButton = dialog.getByRole('button', {name:'Probe capabilities'});
  await expect(probeButton).toHaveAccessibleDescription('Probe model fixture:4b');
  await dialog.getByLabel('Default model').selectOption('alternate:4b');
  await expect(probeButton).toHaveAccessibleDescription('Probe model alternate:4b');
  const context = dialog.getByLabel("Context tokens");
  const saved = await context.inputValue();
  const draft = saved === "4096" ? "8192" : "4096";
  let writes = 0;
  page.on("request", request => { if (request.method() === "PATCH") writes++; });
  await context.fill(draft);
  await expect(probeButton).toHaveAccessibleDescription(`Probe model alternate:4b · Probes use the saved context of ${saved} tokens.`);
  await context.fill(saved);
  await expect(probeButton).toHaveAccessibleDescription("Probe model alternate:4b");
  await context.fill(draft);
  await expect(dialog.getByLabel('Model metadata')).toContainText('Model-declared context limit 32768 tokens');
  await expect(dialog.getByLabel("Model metadata")).not.toContainText("0 tokens");
  await expect(dialog.getByLabel("Model metadata")).not.toContainText("-1 tokens");
  let sent=0;
  await page.route('**/api/models/*/probe', async route=>{
    expect(decodeURIComponent(new URL(route.request().url()).pathname)).toBe('/api/models/alternate:4b/probe');
    sent++;
    await route.fulfill({json:{tools:false,vision:false,structured:true,context_requested:8192,context_max_advertised:-2,context_effective:4096}});
  });
  await dialog.getByRole('button',{name:'Probe capabilities'}).click();
  await expect(dialog.getByLabel('Model metadata')).toContainText('Requested context 8192 tokens');
  await expect(dialog.getByLabel("Model metadata")).toContainText("Effective request context 4096 tokens");
  await expect(dialog.getByLabel("Model metadata")).not.toContainText("-2 tokens");
  await expect(context).toHaveValue(draft);
  expect(writes).toBe(0);
  expect(sent).toBe(1);
});

test('pending settings save accepts only one write and supports explicit retry', async ({ page }) => {
  let writes = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const attempt = ++writes;
    await held;
    if (attempt === 1) return route.fulfill({ status: 409, json: { detail: 'Fixture conflict' } });
    return route.fulfill({ json: route.request().postDataJSON() });
  });
  const open = page.getByRole('button', { name: 'Settings', exact: true });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  const texture = dialog.getByLabel('Subtle header texture');
  await texture.click();
  const edited = await texture.isChecked();
  const save = dialog.getByRole('button', { name: 'Save settings' });
  try {
    await save.click();
    await expect.poll(() => writes).toBe(1);
    await dialog.evaluate(form => (form as HTMLFormElement).requestSubmit());
    await expect(save).toBeDisabled({ timeout: 1500 });
    await expect(dialog).toHaveAttribute('aria-busy', 'true');
    await expect(texture).toBeDisabled();
    const close = dialog.getByRole('button', { name: 'Close', exact: true });
    await expect(close).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(close).toBeFocused();
  } finally {
    release();
  }
  await expect(dialog).toContainText('Fixture conflict');
  await expect(save).toBeEnabled();
  expect(await texture.isChecked()).toBe(edited);
  expect(writes).toBe(1);
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  expect(writes).toBe(2);
});

for (const outcome of ['success', 'failure', 'expired']) {
  test('dismissed save handles ' + outcome, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let writes = 0;
    await page.route('**/api/config', async route => {
      if (route.request().method() !== 'PATCH') return route.continue();
      writes++;
      await held;
      if (outcome === 'failure') return route.fulfill({ status: 409, json: { detail: 'Fixture conflict' } });
      await route.fulfill({ json: route.request().postDataJSON() });
    });
    const open = page.getByRole('button', { name: 'Settings', exact: true });
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    const texture = dialog.getByLabel('Subtle header texture');
    await open.click();
    const original = await texture.isChecked();
    await texture.click();
    try {
      await dialog.getByRole('button', { name: 'Save settings' }).click();
      await expect.poll(() => writes).toBe(1);
      await page.keyboard.press('Escape');
      await expect(open).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      await expect(page.getByText('Saving settings…', { exact: true })).toBeVisible();
      if (outcome === 'expired') {
        await page.route('**/api/sessions/*', route => route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
        await page.locator('.session-row.active').click();
        await rePairFixture(page);
        await open.click();
        await expect(texture).toBeChecked({ checked: original });
      }
      const response = page.waitForResponse(r => r.request().method() === 'PATCH' && r.url().endsWith('/api/config'));
      release();
      await (await response).finished();
      await expect(open).toBeEnabled();
      if (outcome === 'failure') {
        await expect(page.getByRole('alert')).toContainText('Fixture conflict');
        const dismiss = page.getByRole('button', { name: 'Dismiss settings error' });
        await dismiss.focus();
        await page.keyboard.press('Enter');
        await expect(open).toBeFocused();
        await expect(dismiss).toHaveCount(0);
      }
      if (outcome !== 'expired') await open.click();
      await expect(texture).toBeChecked({ checked: outcome === 'success' ? !original : original });
      if (outcome === 'expired') {
        await page.keyboard.press('Escape');
        await open.click();
        await expect(texture).toBeChecked({ checked: original });
      }
      expect(writes).toBe(1);
    } finally {
      release();
    }
  });
}

test('settings receipt must confirm submitted preferences before closing', async ({ page }) => {
  let writes = 0;
  await page.route('**/api/config', route => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const submitted = route.request().postDataJSON();
    const replies = [
      null,
      { model: submitted.model },
      { ...submitted, visual_effects: !submitted.visual_effects },
      Object.fromEntries(Object.entries(submitted).reverse()),
    ];
    return route.fulfill({ contentType: 'application/json', body: JSON.stringify(replies[writes++]) });
  });
  const open = page.getByRole('button', { name: 'Settings', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await open.click();
  const texture = dialog.getByLabel('Subtle header texture');
  const original = await texture.isChecked();
  await texture.click();
  const save = dialog.getByRole('button', { name: 'Save settings' });
  for (let attempt = 1; attempt <= 3; attempt++) {
    await save.click();
    await expect.poll(() => writes).toBe(attempt);
    await expect(save).toBeEnabled();
    await expect(dialog).toContainText('Delivery is uncertain');
    await expect(texture).toBeChecked({ checked: !original });
    expect(await page.locator('.workbench').evaluate(el => el.classList.contains('effects'))).toBe(original);
  }
  await save.click();
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
  await expect(page.getByText(/Delivery is uncertain/)).toHaveCount(0);
  await open.click();
  await expect(texture).toBeChecked({ checked: !original });
  expect(writes).toBe(4);
});

test('Settings waits for fresh preferences after re-pairing', async ({ page }) => {
  const open = page.getByRole('button', { name: 'Settings', exact: true });
  await expect(open).toBeEnabled();
  await page.route('**/api/sessions/*', route => route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
  await page.locator('.session-row.active').click();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    await held;
    await route.continue();
  }, { times: 1 });
  await expect(open).toBeHidden();
  const pairing = rePairFixture(page);
  try {
    await expect(open).toBeVisible();
    await expect(open).toBeDisabled({ timeout: 2000 });
  } finally {
    release();
    await pairing;
  }
  await open.click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
});
