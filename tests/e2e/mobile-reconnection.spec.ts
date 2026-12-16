import type { Page } from '@playwright/test';
import { test, expect } from './helpers';

test('a broken SSH forward exhausts the stream budget and reconnects on demand', async ({page}) => {
  await page.goto('/api/health');
  let attempts = 0;
  let broken = true;
  await page.route('**/api/sessions/*/events?*', route => {
    attempts++;
    return broken ? route.abort('connectionreset') : route.continue();
  });
  await page.goto('/');
  const notice = page.getByRole('status').filter({hasText: 'Live updates disconnected.'});
  await expect(notice).toContainText('Automatic retries stopped.', {timeout:12000});
  expect(attempts).toBe(4);
  await expect(notice).toContainText('Termius');
  const input = page.getByRole('textbox', {name:'Message',exact:true});
  await input.fill('Keep this unsent draft.');
  broken = false;
  await page.getByRole('button', {name:'Reconnect live updates'}).click();
  await expect(notice).toBeHidden();
  await expect.poll(()=>attempts).toBe(5);
  await expect(input).toHaveValue('Keep this unsent draft.');
});

async function loseMessageResponse(page: Page) {
  let posted = 0;
  await page.route('**/api/sessions/*/messages', async route => {
    posted++;
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort('connectionreset');
  });
  return () => posted;
}

test('response loss after a committed message warns about uncertain delivery and never resends', async ({page}) => {
  const postCount = await loseMessageResponse(page);
  await page.getByLabel('Message',{exact:true}).fill('Hello from the interrupted forward.');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('POST /api/sessions/:session/messages');
  await expect(page.getByRole('alert')).toContainText('Delivery is uncertain');
  await page.reload();
  await expect(page.locator('.message.user')).toHaveCount(1);
  await expect(page.locator('.message.assistant').last()).toBeVisible();
  expect(postCount()).toBe(1);
});

test('startup connection failure recovers with the existing pairing', async ({page})=>{
  let available=false;
  await page.route('**/api/config',route=>available?route.continue():route.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('GET /api/config');
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await expect(settings).toBeDisabled();
  available=true;
  await page.getByRole('button',{name:'Reconnect workspace'}).click();
  await expect(page.locator('.session-row.active')).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Reconnect workspace'})).toBeHidden();
  await expect(settings).toBeEnabled();
});

test('a Chromium network disconnect shows a transport warning and restores the same live session', async ({page,context})=>{
  const draft=page.getByLabel('Message',{exact:true});
  await draft.fill('Keep the draft while offline.');
  const active=await page.locator('.session-row.active').innerText();
  try {
    await context.setOffline(true);
    await expect(page.getByRole('status').filter({hasText:'Live updates disconnected.'})).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await expect(page.getByText('Live updates disconnected.',{exact:false})).toBeHidden();
  await expect(draft).toHaveValue('Keep the draft while offline.');
  expect(await page.locator('.session-row.active').innerText()).toBe(active);
});

for (const target of ['session', 'session list']) {
  test('background refresh failure preserves uncertain message delivery for ' + target, async ({ page }) => {
    const postCount = await loseMessageResponse(page);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const endpoint = target === 'session' ? '**/api/sessions/*' : '**/api/sessions';
    await page.route(endpoint, async route => {
      await gate;
      await route.fulfill({ status: 503, json: { detail: 'Background read unavailable' } });
    }, { times: 1 });
    const alerts = page.getByRole('alert');
    const uncertain = alerts.filter({ hasText: 'Delivery is uncertain' });
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('Hello from the interrupted forward.');
    try {
      await page.getByRole('button', { name: 'RUN', exact: true }).click();
      await expect(uncertain).toBeVisible();
    } finally {
      release();
    }
    const diagnostic = alerts.filter({ hasText: 'Background read unavailable' });
    await expect(diagnostic).toBeVisible();
    await expect(uncertain).toBeVisible();
    expect(postCount()).toBe(1);
    await input.fill('do not overwrite the new draft');
    const recovered = page.waitForResponse(endpoint);
    await diagnostic.getByRole('button', { name: 'Refresh ' + target, exact: true }).click();
    expect((await recovered).ok()).toBeTruthy();
    await expect(diagnostic).toHaveCount(0);
    await expect(uncertain).toBeVisible();
    await expect(input).toHaveValue('do not overwrite the new draft');
    await page.reload();
    await expect(page.locator('.message.user')).toHaveCount(1);
    expect(postCount()).toBe(1);
  });
}

for (const destination of ['another session', 'a newer snapshot', 'pairing expiry']) {
  test('delayed completion read respects ' + destination, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    const postCount = await loseMessageResponse(page);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const expired = destination === 'pairing expiry';
    await page.route('**/api/sessions/*', async route => {
      await gate;
      await route.fulfill({ status: expired ? 401 : 503, json: { detail: 'Old completion read' } });
    }, { times: 1 });
    const held = page.waitForRequest('**/api/sessions/*');
    const alerts = page.getByRole('alert');
    await input.fill('Hello from the interrupted forward.');
    try {
      await page.getByRole('button', { name: 'RUN', exact: true }).click();
      await expect(alerts.filter({ hasText: 'Delivery is uncertain' })).toBeVisible();
      await held;
      if (!expired) {
        const next = page.waitForResponse('**/api/sessions/*');
        if (destination === 'another session') {
          await page.getByRole('button', { name: '+ New session' }).click();
          await expect(input).toHaveValue('');
        } else {
          await page.locator('.session-row.active').click();
        }
        expect((await next).ok()).toBeTruthy();
        await input.fill('new local draft');
      }
    } finally {
      release();
    }
    const response = await (await held).response();
    expect(response?.status()).toBe(expired ? 401 : 503);
    await response!.finished();
    if (expired) {
      await expect(alerts).toContainText('Pairing expired');
      await expect(page.getByRole('button', { name: 'Pair tab' })).toBeVisible();
      await expect(input).toHaveCount(0);
    } else {
      await page.evaluate(() => new Promise<void>(resolve =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      await expect(alerts.filter({ hasText: 'Old completion read' })).toHaveCount(0);
      await expect(alerts.filter({ hasText: 'Delivery is uncertain' })).toBeVisible();
      await expect(input).toHaveValue('new local draft');
    }
    expect(postCount()).toBe(1);
  });
}

test.describe('mobile warning recovery', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

  test('a short keyboard viewport keeps both warnings and recovery reachable', async ({ page }) => {
    const postCount = await loseMessageResponse(page);
    await page.route('**/api/sessions/*', route =>
      route.fulfill({ status: 503, json: { detail: 'Details unavailable' } }), { times: 1 });
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('Hello from the interrupted forward.');
    const run = page.getByRole('button', { name: 'RUN', exact: true });
    await run.tap();
    const alerts = page.getByRole('alert');
    const uncertain = alerts.filter({ hasText: 'Delivery is uncertain' });
    const detail = alerts.filter({ hasText: 'Details unavailable' });
    await expect(uncertain).toBeVisible();
    await expect(detail).toBeVisible();
    const draft = 'Another line\n'.repeat(12);
    await input.fill(draft);
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport, 'height', { configurable: true, value: 190 });
      viewport.dispatchEvent(new Event('resize'));
    });
    await expect(page.locator('.workbench')).toHaveCSS('height', '190px');
    for (const control of [input, run]) {
      const box = (await control.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(190);
    }
    await detail.getByRole('button', { name: 'Refresh session' }).tap();
    await expect(detail).toHaveCount(0);
    await expect(uncertain).toBeVisible();
    await uncertain.getByRole('button', { name: 'Dismiss error' }).tap();
    await expect(alerts).toHaveCount(0);
    await expect(input).toHaveValue(draft);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(postCount()).toBe(1);
  });
});

test('malformed startup preferences offer reconnect without opening Settings', async ({ page }) => {
  const invalid = [
    null, {unexpected: true}, {visual_effects: 'false'}, {retention_days: 366}, {num_ctx: 2047},
    {num_predict: 0}, {temperature: 1.1}, {max_tool_calls: 21},
    {keep_alive: 'forever'}, {model: 'x'.repeat(161)}, {model: 'bad\nname'},
  ];
  const replies = [...invalid, {num_ctx: 2048, num_predict: 16384, retention_days: 365, temperature: 0, keep_alive: "0", model: "😀".repeat(160)}];
  await page.route('**/api/config', async route => {
    const response = await route.fetch();
    const patch = replies.shift();
    const config = patch === null ? null : {...await response.json(), ...patch};
    await route.fulfill({contentType: 'application/json', body: JSON.stringify(config)});
  }, {times: replies.length});
  await page.reload();
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  const reconnect = page.getByRole('button', { name: 'Reconnect workspace' });
  for (let attempt = 0; attempt < invalid.length; attempt++) {
    await expect(page.getByRole('alert')).toContainText('Invalid preferences');
    await expect(settings).toBeDisabled();
    await expect(page.locator('.workbench')).not.toHaveClass(/effects/);
    const response = page.waitForResponse(r => r.url().endsWith('/api/config'));
    await reconnect.click();
    await (await response).finished();
  }
  await expect(reconnect).toBeHidden();
  await settings.click();
  await expect(page.getByLabel('Retention days')).toHaveValue('365');
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
});

for (const moveFocus of [false, true]) {
  test('keyboard workspace retry ' + (moveFocus ? 'respects navigation' : 'retains focus'), async ({ page }) => {
    let reads = 0;
    let fail!: () => void;
    let succeed!: () => void;
    const first = new Promise<void>(resolve => { fail = resolve; });
    const second = new Promise<void>(resolve => { succeed = resolve; });
    await page.route('**/api/config', async route => {
      const attempt = ++reads;
      if (attempt === 2) await first;
      if (attempt <= 2) return route.fulfill({ status: 503, json: { detail: 'Offline ' + attempt } });
      await second;
      await route.continue();
    });
    await page.reload();
    const retry = page.getByRole('button', { name: 'Reconnect workspace' });
    const activity = page.getByRole('button', { name: 'Activity', exact: true });
    try {
      await retry.focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => reads).toBe(2);
      await expect(retry).toBeFocused({ timeout: 1500 });
      await expect(retry).toHaveAttribute('aria-busy', 'true');
      await page.keyboard.press('Enter');
      fail();
      await expect(page.getByRole('alert')).toContainText('Offline 2');
      await expect(retry).toBeFocused();
      await expect(retry).toBeEnabled();
      expect(reads).toBe(2);
      await page.keyboard.press('Enter');
      await expect.poll(() => reads).toBe(3);
      if (moveFocus) await activity.focus();
      succeed();
      await expect(retry).toBeHidden();
      await expect(moveFocus ? activity : page.getByLabel('Message', { exact: true })).toBeFocused();
    } finally {
      fail();
      succeed();
    }
  });
}
