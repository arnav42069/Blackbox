import { test, expect } from './helpers';

test('confirmed session creation survives a failed list refresh', async ({ page }) => {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep this in the prior session');
  let creates = 0;
  await page.route('**/api/sessions', route => {
    if (route.request().method() === 'POST') {
      creates++;
      return route.continue();
    }
    return route.fulfill({ status: 503, json: { detail: 'List unavailable' } });
  });
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(page.getByRole('alert')).toContainText('List unavailable');
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.first()).toHaveClass(/active/);
  await expect(input).toHaveValue('');
  await rows.nth(1).click();
  await expect(input).toHaveValue('keep this in the prior session');
  expect(creates).toBe(1);
});

test('loss of a creation response never resends the POST', async ({ page }) => {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('still editing');
  let creates = 0;
  await page.route('**/api/sessions', async route => {
    if (route.request().method() !== 'POST') return route.continue();
    creates++;
    const saved = await route.fetch();
    expect(saved.ok()).toBeTruthy();
    await route.abort('connectionreset');
  });
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(page.getByRole('alert')).toContainText('Delivery is uncertain');
  await expect(input).toHaveValue('still editing');
  await page.reload();
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.first()).toHaveClass(/active/);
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
