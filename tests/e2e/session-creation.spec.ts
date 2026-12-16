import { test, expect } from './helpers';

for (const stale of [false, true]) {
  test('confirmed session creation survives a ' + (stale ? 'stale' : 'failed') + ' list refresh', async ({ page }) => {
    const rows = page.locator('.session-row');
    const count = await rows.count();
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('keep this in the prior session');
    let creates = 0;
    let reads = 0;
    await page.route('**/api/sessions', route => {
      if (route.request().method() === 'POST') {
        creates++;
        return route.continue();
      }
      reads++;
      if (reads === 2) return route.fulfill({ status: 503, json: { detail: 'Still offline' } });
      if (reads === 3) return route.continue();
      if (stale) return route.fulfill({ json: [] });
      return route.fulfill({ status: 503, json: { detail: 'List unavailable' } });
    });
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect(page.getByRole('alert')).toContainText(stale ? 'out of date' : 'List unavailable');
    await expect(rows).toHaveCount(count + 1);
    await expect(rows.first()).toHaveClass(/active/);
    await expect(input).toHaveValue('');
    await rows.nth(1).click();
    await expect(input).toHaveValue('keep this in the prior session');
    const retry = page.getByRole('button', { name: 'Refresh session list', exact: true });
    await retry.press('Enter');
    await expect(page.getByRole('alert')).toContainText('Still offline');
    await expect(input).toBeFocused();
    await retry.press('Enter');
    await expect(retry).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('keep this in the prior session');
    await expect(rows.nth(1)).toHaveClass(/active/);
    expect(reads).toBe(3);
    expect(creates).toBe(1);
  });
}

test('loss of a creation response never resends the POST', async ({ page }) => {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('still editing');
  let creates = 0;
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions', async route => {
    if (route.request().method() !== 'POST') {
      if (++reads === 1) {
        await held;
        return route.fulfill({ status: 503, json: { detail: 'List offline' } });
      }
      return route.continue();
    }
    creates++;
    const saved = await route.fetch();
    expect(saved.ok()).toBeTruthy();
    await route.abort('connectionreset');
  });
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(page.getByRole('alert')).toContainText('Delivery is uncertain');
  await expect(input).toHaveValue('still editing');
  // A failed navigation and a later successful one must not hide an uncertain write.
  await page.route('**/api/sessions/*', route =>
    route.fulfill({ status: 503, json: { detail: 'Selection unavailable' } }), { times: 1 });
  await rows.nth(1).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Selection unavailable' })).toBeVisible();
  await rows.nth(1).click();
  await expect(rows.nth(1)).toHaveClass(/active/);
  await expect(page.getByRole('alert').filter({ hasText: 'Selection unavailable' })).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('Delivery is uncertain');
  await rows.first().click();
  await expect(input).toHaveValue('still editing');
  const check = page.getByRole('button', { name: 'Check saved sessions' });
  expect(reads).toBe(0);
  try {
    await check.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); }, undefined, { timeout: 2000 });
    await expect.poll(() => reads).toBe(1);
    await expect(check).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('List offline');
  await expect(page.getByRole('alert')).toContainText('Delivery is uncertain');
  await check.press('Enter');
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.nth(1)).toHaveClass(/active/);
  await expect(input).toHaveValue('still editing');
  await expect(page.getByRole('alert')).toContainText('Session list refreshed');
  await expect(page.getByRole('alert')).not.toContainText('List offline');
  await expect(page.getByRole('alert')).toContainText('Delivery is uncertain');
  expect(reads).toBe(2);
  expect(creates).toBe(1);
});

test('a failed creation refresh keeps a later choice and both drafts', async ({ page }) => {
  const rows = page.locator('.session-row');
  const input = page.getByLabel('Message', { exact: true });
  const add = page.getByRole('button', { name: '+ New session' });
  await input.fill('first draft');
  await add.click();
  await expect(input).toHaveValue('');
  await input.fill('second draft');
  const count = await rows.count();
  let release!: () => void;
  const delay = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') return route.continue();
    await delay;
    await route.fulfill({ status: 503, json: { detail: 'List unavailable' } });
  });
  const refresh = page.waitForRequest(request => request.method() === 'GET' &&
    new URL(request.url()).pathname === '/api/sessions');
  try {
    await add.click();
    await refresh;
    await expect(add).toBeDisabled();
    await rows.nth(1).click();
    await expect(input).toHaveValue('first draft');
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Session created');
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.nth(2)).toHaveClass(/active/);
  await expect(input).toHaveValue('first draft');
  await rows.nth(1).click();
  await expect(input).toHaveValue('second draft');
  await rows.first().click();
  await expect(input).toHaveValue('');
});

test('pairing expiration during creation refresh stops navigation', async ({ page }) => {
  await page.getByLabel('Message', { exact: true }).fill('private draft');
  let creates = 0, refreshes = 0, detailLoads = 0;
  page.on('request', request => {
    if (/^\/api\/sessions\/[^/]+$/.test(new URL(request.url()).pathname)) detailLoads++;
  });
  await page.route('**/api/sessions', route => {
    if (route.request().method() === 'POST') {
      creates++;
      return route.continue();
    }
    refreshes++;
    return route.fulfill({ status: 401, json: { detail: 'Pair this tab' } });
  });
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(page.getByRole('alert')).toContainText('Pairing expired');
  await expect(page.getByRole('button', { name: 'Pair tab' })).toBeVisible();
  await expect(page.locator('.session-row')).toHaveCount(0);
  await expect(page.getByLabel('Message', { exact: true })).toHaveCount(0);
  expect({ creates, refreshes, detailLoads }).toEqual({ creates: 1, refreshes: 1, detailLoads: 0 });
});

test('a saved session with unavailable details can be opened without creating again', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  const rows = page.locator('.session-row');
  const count = await rows.count();
  await input.fill('draft in original session');
  await page.locator('input[type=file]').setInputFiles({
    name: 'prior.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
  });
  const preview = page.getByAltText('Preview prior.png');
  await expect(preview).toBeVisible();
  let creates = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/sessions') creates++;
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({ status: 503, json: { detail: 'Details unavailable' } }), { times: 1 });
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(rows).toHaveCount(count + 1);
  const warning = page.getByRole('alert');
  await expect(warning).toContainText('Details unavailable');
  await expect(rows.nth(1)).toHaveClass(/active/);
  await expect(input).toHaveValue('draft in original session');
  await expect(preview).toBeVisible();
  await expect(warning).toContainText('Session created');
  await expect(warning).toContainText('Select it in Sessions');
  await rows.first().click();
  await expect(rows.first()).toHaveClass(/active/);
  await expect(input).toHaveValue('');
  await expect(preview).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  await rows.nth(1).click();
  await expect(input).toHaveValue('draft in original session');
  expect(creates).toBe(1);
});

for (const [kind, receipt] of [
  ['null', null], ['missing id', {}], ['blank id', { id: ' ' }], ['numeric id', { id: 42 }],
] as const) {
  test('unconfirmed session creation preserves the draft for ' + kind, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    const rows = page.locator('.session-row');
    const before = await rows.allTextContents();
    await input.fill('keep editing the original');
    let creates = 0;
    let reads = 0;
    await page.route('**/api/sessions', route => {
      if (route.request().method() === 'POST') {
        creates++;
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(receipt) });
      }
      reads++;
      return route.fulfill({ status: 503, json: { detail: 'List unavailable' } });
    });
    await page.route('**/api/sessions/*', route => {
      reads++;
      return route.abort();
    });
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect(page.getByRole('alert')).toContainText('Delivery is uncertain', { timeout: 2500 });
    await expect(input).toHaveValue('keep editing the original');
    expect(await rows.allTextContents()).toEqual(before);
    expect(creates).toBe(1);
    expect(reads).toBe(0);
  });
}

test('pending creation prevents repeated requests and unlocks after rejection', async ({ page }) => {
  const add = page.getByRole('button', { name: '+ New session' });
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('original');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  await page.route('**/api/sessions', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    writes++;
    await gate;
    await route.fulfill({ status: 409, json: { detail: 'Creation rejected ' + writes } });
  });
  try {
    await add.click();
    await expect.poll(() => writes).toBe(1);
    await expect(add).toBeDisabled({ timeout: 2000 });
    await add.evaluate(button => (button as HTMLButtonElement).click());
    await input.fill('still editing');
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Creation rejected 1');
  await expect(add).toBeEnabled();
  await expect(input).toHaveValue('still editing');
  await add.click();
  await expect(page.getByRole('alert')).toContainText('Creation rejected 2');
  expect(writes).toBe(2);
});

test('mobile creation uncertainty is readable without closing Sessions', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep this draft');
  await page.getByRole('button', { name: 'Open Sessions', exact: true }).click();
  let creates = 0;
  await page.route('**/api/sessions', route => {
    if (route.request().method() !== 'POST') return route.continue();
    creates++;
    return route.abort('connectionreset');
  });
  await page.getByRole('button', { name: '+ New session' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Delivery is uncertain');
  await alert.click({ trial: true, timeout: 2000 });
  await expect(input).toHaveValue('keep this draft');
  expect(creates).toBe(1);
});

test('creation uncertainty survives an unrelated message rejection', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('original draft');
  let creates = 0;
  await page.route('**/api/sessions', route => {
    if (route.request().method() !== 'POST') return route.continue();
    creates++;
    return route.abort('connectionreset');
  });
  await page.route('**/api/sessions/*/messages', route =>
    route.fulfill({ status: 409, json: { detail: 'Message rejected' } }));
  await page.getByRole('button', { name: '+ New session' }).click();
  const uncertain = page.getByRole('alert').filter({ hasText: 'Delivery is uncertain' });
  await expect(uncertain).toBeVisible();
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  const rejected = page.getByRole('alert').filter({ hasText: 'Message rejected' });
  await expect(rejected).toBeVisible();
  await expect(uncertain).toBeVisible({ timeout: 1500 });
  await rejected.getByRole('button', { name: 'Dismiss error' }).press('Enter');
  await expect(rejected).toHaveCount(0);
  await uncertain.getByRole('button', { name: 'Dismiss creation error' }).press('Enter');
  await expect(uncertain).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('original draft');
  expect(creates).toBe(1);
});

for (const status of [200, 409]) {
  test('late creation after pairing expiry ignores status ' + status, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let creates = 0;
    let refreshes = 0;
    await page.route('**/api/sessions', async route => {
      if (route.request().method() !== 'POST') {
        refreshes++;
        return route.fulfill({ json: [] });
      }
      creates++;
      await held;
      await route.fulfill({ status, json: status === 200 ? { id: 'late' } : { detail: 'Late rejection' } });
    });
    await page.route('**/api/sessions/*', route =>
      route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
    const response = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/api/sessions'));
    try {
      await page.getByRole('button', { name: '+ New session' }).click();
      await expect.poll(() => creates).toBe(1);
      await page.locator('.session-row.active').click();
      await expect(page.getByRole('alert')).toContainText('Pairing expired');
    } finally {
      release();
    }
    await (await response).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(page.getByRole('alert')).toContainText('Pairing expired');
    await expect(page.getByRole('button', { name: 'Pair tab' })).toBeVisible();
    expect({ creates, refreshes }).toEqual({ creates: 1, refreshes: 0 });
  });
}

test('late creation rejection leaves a newer mobile drawer open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep editing');
  const open = page.getByRole('button', { name: 'Open Sessions', exact: true });
  await open.click();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let posts = 0;
  await page.route('**/api/sessions', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++;
    await held;
    await route.fulfill({ status: 409, json: { detail: 'Late creation rejection' } });
  });
  try {
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect.poll(() => posts).toBe(1);
    await page.locator('.session-row.active').click();
    await open.click({ timeout: 3000 });
  } finally {
    release();
  }
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Late creation rejection');
  const drawer = page.locator('#workspace-sessions');
  await expect(drawer).toHaveClass(/open/);
  await drawer.getByRole('button', { name: 'Close' }).click();
  await alert.click({ trial: true, timeout: 2000 });
  await expect(input).toHaveValue('keep editing');
  expect(posts).toBe(1);
});

test('dismissed creation list retry cannot replace an uncertain write warning', async ({ page }) => {
  let posts = 0;
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      if (++posts === 1) return route.abort('connectionreset');
      return route.continue();
    }
    if (++reads > 1) await held;
    await route.fulfill({ status: 503, json: { detail: 'List unavailable' } });
  });
  const add = page.getByRole('button', { name: '+ New session' });
  await add.click();
  const uncertain = page.getByRole('alert').filter({ hasText: 'Delivery is uncertain' });
  await expect(uncertain).toBeVisible();
  await add.click();
  const warning = page.getByRole('alert').filter({ hasText: 'Session created' });
  await expect(warning).toBeVisible();
  const input = page.getByLabel('Message', { exact: true });
  await expect(add).toBeEnabled();
  await input.fill('keep draft');
  const retry = warning.getByRole('button', { name: 'Refresh session list' });
  const response = page.waitForResponse(r => r.url().endsWith('/api/sessions') && r.request().method() === 'GET');
  try {
    await retry.evaluate((button: HTMLButtonElement) => {
      button.click();
      button.click();
    });
    await expect.poll(() => reads).toBe(2);
    await expect(retry).toBeDisabled();
    await warning.getByRole('button', { name: 'Dismiss creation refresh error' }).press('Enter');
    await expect(input).toBeFocused();
  } finally {
    release();
  }
  await (await response).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(warning).toHaveCount(0);
  await expect(uncertain).toBeVisible();
  await expect(input).toHaveValue('keep draft');
  expect({ posts, reads }).toEqual({ posts: 2, reads: 2 });
});

test('manual creation waits for startup configuration and session list', async ({ page }) => {
  let config!: () => void;
  let list!: () => void;
  const configGate = new Promise<void>(resolve => { config = resolve; });
  const listGate = new Promise<void>(resolve => { list = resolve; });
  let reads = 0;
  let writes = 0;
  await page.route('**/api/config', async route => {
    await configGate;
    await route.continue();
  });
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') writes++;
    else { reads++; await listGate; }
    await route.continue();
  });
  const add = page.getByRole('button', { name: '+ New session' });
  try {
    await page.reload();
    await expect(add).toBeDisabled();
    config();
    await expect.poll(() => reads).toBe(1);
    await expect(add).toBeDisabled();
    await add.evaluate((button: HTMLButtonElement) => button.click());
  } finally {
    config();
    list();
  }
  await expect(page.locator('.session-row.active')).toHaveCount(1);
  await expect(add).toBeEnabled();
  expect(writes).toBe(0);
  await add.click();
  await expect.poll(() => writes).toBe(1);
});

test('dismissed saved session check cannot clear a confirmed creation warning', async ({ page }) => {
  let posts = 0;
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      if (++posts === 1) return route.abort('connectionreset');
      return route.continue();
    }
    if (++reads > 1) {
      await held;
      return route.continue();
    }
    await route.fulfill({ status: 503, json: { detail: 'List unavailable' } });
  });
  const add = page.getByRole('button', { name: '+ New session' });
  await add.click();
  const uncertain = page.getByRole('alert').filter({ hasText: 'Delivery is uncertain' });
  await expect(uncertain).toBeVisible();
  await add.click();
  const warning = page.getByRole('alert').filter({ hasText: 'Session created' });
  await expect(warning).toBeVisible();
  const input = page.getByLabel('Message', { exact: true });
  await expect(add).toBeEnabled();
  await input.fill('keep draft');
  const response = page.waitForResponse(r => r.url().endsWith('/api/sessions') && r.request().method() === 'GET');
  try {
    await uncertain.getByRole('button', { name: 'Check saved sessions' }).click();
    await expect.poll(() => reads).toBe(2);
    await uncertain.getByRole('button', { name: 'Dismiss creation error' }).press('Enter');
  } finally {
    release();
  }
  await (await response).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(uncertain).toHaveCount(0);
  await expect(warning).toBeVisible();
  await expect(input).toHaveValue('keep draft');
  expect(posts).toBe(2);
});

test('saved session check cannot interrupt a pending creation refresh', async ({ page }) => {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  let posts = 0;
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      if (++posts === 1) return route.abort('connectionreset');
      return route.continue();
    }
    if (++reads === 1) await held;
    await route.fulfill({ status: 503, json: { detail: 'List unavailable' } });
  });
  const add = page.getByRole('button', { name: '+ New session' });
  const check = page.getByRole('button', { name: 'Check saved sessions' });
  await add.click();
  await expect(check).toBeEnabled();
  try {
    await add.click();
    await expect.poll(() => reads).toBe(1);
    await check.press('Enter');
    await expect(check).toBeDisabled();
  } finally {
    release();
  }
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.first()).toHaveClass(/active/);
  await expect(check).toBeEnabled();
  expect(reads).toBe(1);
  expect(posts).toBe(2);
});

for (const reconnect of [false, true]) {
  test('lost automatic creation response on ' + (reconnect ? 'reconnect' : 'startup') + ' offers only read recovery', async ({ page }) => {
    let posts = 0;
    let reads = 0;
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        posts++;
        return route.abort('connectionreset');
      }
      if (reconnect && reads++ === 0) return route.fulfill({ status: 503, json: { detail: 'Offline' } });
      return route.fulfill({ json: [] });
    });
    await page.reload();
    const retry = page.getByRole('button', { name: 'Reconnect workspace' });
    if (reconnect) await retry.press('Enter');
    const check = page.getByRole('button', { name: 'Check saved sessions' });
    await expect(check).toBeEnabled();
    await expect(retry).toHaveCount(0);
    if (reconnect) await expect(check).toBeFocused();
    await check.press('Enter');
    await expect(page.getByText(/No saved sessions appeared in this check/)).toBeVisible();
    await expect(page.getByText(/Delivery is uncertain/)).toBeVisible();
    expect(posts).toBe(1);
  });
}

test('lost automatic creation leaves newer keyboard navigation alone', async ({ page }) => {
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      await held;
      return route.abort('connectionreset');
    }
    if (++reads === 1) return route.fulfill({ status: 503, json: { detail: 'Offline' } });
    return route.fulfill({ json: [] });
  });
  await page.reload();
  const activity = page.getByRole('button', { name: 'Activity', exact: true });
  try {
    await page.getByRole('button', { name: 'Reconnect workspace' }).press('Enter');
    await expect.poll(() => reads).toBe(2);
    await activity.focus();
  } finally {
    release();
  }
  await expect(page.getByRole('button', { name: 'Check saved sessions' })).toBeEnabled();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(activity).toBeFocused();
});
