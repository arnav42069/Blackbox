import type { Page } from '@playwright/test';
import { test, expect } from './helpers';

const endpoint = '**/api/sessions/*/export';
const fixture = { title: 'Synthetic', model: 'fixture', messages: [] };

async function startExport(page: Page) {
  await page.getByRole('button', { name: 'Session tools' }).click();
  await page.getByRole('button', { name: 'Export', exact: true }).click();
}

async function interceptDownloads(page: Page, fail = false) {
  return page.evaluateHandle(shouldFail => {
    const state = { created: 0, revoked: 0, clicks: 0, filename: '' };
    const urls = new Set<string>();
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      if (blob instanceof Blob && blob.type === 'application/json') {
        urls.add(url);
        state.created++;
      }
      return url;
    };
    URL.revokeObjectURL = url => {
      if (urls.has(url)) state.revoked++;
      revoke(url);
    };
    HTMLAnchorElement.prototype.click = function () {
      state.clicks++;
      state.filename = this.download;
      if (shouldFail) throw new Error('Synthetic download failure');
    };
    return state;
  }, fail);
}

for (const fail of [true, false]) {
  test('session export releases the URL after ' + (fail ? 'failure' : 'success'), async ({ page }) => {
    await page.route(endpoint, route => route.fulfill({ json: fixture }));
    const state = await interceptDownloads(page, fail);
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('original draft');
    await startExport(page);
    if (fail) await expect(page.getByRole('alert')).toContainText('Synthetic download failure');
    await expect.poll(() => state.jsonValue(), { timeout: 3000 }).toEqual({
      created: 1, clicks: 1, revoked: 1, filename: 'blackbox-session.json',
    });
    await expect(input).toHaveValue('original draft');
  });
}

for (const fail of [true, false]) {
  test('late export ' + (fail ? 'failure' : 'success') + ' stays isolated after navigation', async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('original draft');
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect(input).toHaveValue('');
    const state = await interceptDownloads(page);
    // Simulate a transport that still delivers a response after cancellation.
    const cancellation = await page.evaluateHandle(() => {
      const status = { aborted: false };
      const fetch = window.fetch.bind(window);
      window.fetch = (resource, options) => {
        if (typeof resource === 'string' && resource.endsWith('/export')) {
          options?.signal?.addEventListener('abort', () => { status.aborted = true; }, { once: true });
          return fetch(resource, { ...options, signal: undefined });
        }
        return fetch(resource, options);
      };
      return status;
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(endpoint, async route => {
      await gate;
      await route.fulfill(fail ? { status: 503, json: { detail: 'Synthetic export failure' } } : { json: fixture });
    });
    const response = page.waitForResponse(endpoint);
    const request = page.waitForRequest(endpoint);
    try {
      await startExport(page);
      await request;
      await page.locator('.session-row').nth(1).click();
      await expect(input).toHaveValue('original draft');
    } finally {
      release();
    }
    await (await response).finished();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect((await cancellation.jsonValue()).aborted).toBe(true);
    expect((await state.jsonValue()).created).toBe(0);
    await expect(page.getByText(/Synthetic export failure/)).toHaveCount(0);
  });
}

test('oversized session export reports the limit without a download', async ({ page }) => {
  const state = await interceptDownloads(page);
  const message = 'Session exceeds the 10,000-message export limit. No file was created.';
  await page.route(endpoint, route => route.fulfill({ status: 422, json: { error: { message } } }));
  await startExport(page);
  await expect(page.getByRole('alert')).toContainText(message);
  expect((await state.jsonValue()).created).toBe(0);
});

const message = { role: 'user', content: 'fixture note', created_at: 123, attachment_ids: ['fixture-id'] };
for (const [kind, data] of [
  ['null', null],
  ['invalid messages', { ...fixture, messages: {} }],
  ['incomplete message', { ...fixture, messages: [{ role: 'user' }] }],
  ['unexpected metadata', { ...fixture, messages: [{ ...message, metadata: 'private fixture' }] }],
  ['unexpected root field', { ...fixture, internal: 'private fixture' }],
  ['invalid attachment', { ...fixture, messages: [{ ...message, attachment_ids: [null] }] }],
] as const) {
  test('invalid session export rejects ' + kind + ' before allocating a URL', async ({ page }) => {
    const state = await interceptDownloads(page);
    await page.route(endpoint, route => route.fulfill({
      contentType: 'application/json', body: JSON.stringify(data),
    }));
    await startExport(page);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('Could not verify the session export', { timeout: 2000 });
    await expect(alert).not.toContainText('private fixture');
    expect((await state.jsonValue()).created).toBe(0);
  });
}

test('session export preserves synthetic transcript and attachment references', async ({ page }) => {
  const data = { ...fixture, messages: [message] };
  await page.route(endpoint, route => route.fulfill({ json: data }));
  await interceptDownloads(page);
  const captured = await page.evaluateHandle(() => {
    const result = { text: '' };
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      if (blob instanceof Blob && blob.type === 'application/json') {
        void blob.text().then(text => { result.text = text; });
      }
      return create(blob);
    };
    return result;
  });
  await startExport(page);
  await expect.poll(() => captured.evaluate(value => value.text)).not.toBe('');
  expect(JSON.parse((await captured.jsonValue()).text)).toEqual(data);
});

test('pending export prevents duplicate clicks and recovers from rejection', async ({ page }) => {
  const state = await interceptDownloads(page);
  const input = page.getByLabel('Message', { exact: true });
  const button = page.getByRole('button', { name: 'Export', exact: true });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route(endpoint, async route => {
    if (++reads === 1) {
      await gate;
      return route.fulfill({ status: 503, json: { detail: 'Export unavailable' } });
    }
    return route.fulfill({ json: fixture });
  });
  try {
    await startExport(page);
    await expect.poll(() => reads).toBe(1);
    await input.fill('keep editing');
    await page.getByRole('button', { name: 'Session tools' }).click();
    await expect(button).toBeDisabled({ timeout: 2000 });
    await button.evaluate(node => (node as HTMLButtonElement).click());
    await expect(page.getByRole('status').filter({ hasText: 'Preparing export' })).toBeVisible();
  } finally {
    release();
  }
  const warning = page.getByRole('alert').filter({ hasText: 'Export unavailable' });
  await expect(warning).toBeVisible();
  await expect(button).toBeEnabled();
  expect(reads).toBe(1);
  await button.click();
  await expect.poll(() => state.evaluate(value => value.clicks)).toBe(1);
  await expect(warning).toHaveCount(0);
  await expect(input).toHaveValue('keep editing');
  expect(reads).toBe(2);
});

test('export errors preserve uncertain message delivery and clear on navigation', async ({ page }) => {
  await interceptDownloads(page);
  await page.route(endpoint, route => route.fulfill({ status: 503, json: { detail: 'Export failed' } }));
  await page.route('**/api/sessions/*/messages', route => route.fulfill({ json: {} }));
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('unconfirmed');
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  const delivery = page.getByRole('alert').filter({ hasText: 'Delivery is uncertain' });
  await expect(delivery).toBeVisible();
  await startExport(page);
  const warning = page.getByRole('alert').filter({ hasText: 'Export failed' });
  await expect(warning).toBeVisible();
  await expect(delivery).toBeVisible();
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  await expect(warning).toHaveCount(0);
  await expect(delivery).toBeVisible();
});

test('damaged attachment references show an export error without a file', async ({ page }) => {
  const state = await interceptDownloads(page);
  const message = 'Cannot export this session because its attachment references are invalid.';
  await page.route(endpoint, route => route.fulfill({ status: 422, json: { error: { message } } }));
  await startExport(page);
  await expect(page.getByRole('alert')).toContainText(message);
  expect((await state.jsonValue()).created).toBe(0);
});

for (const [kind, body] of [
  ['null', null],
  ['object detail', { detail: { reason: 'fixture' } }],
  ['non-string message', { error: { message: ['fixture'] } }],
] as const) {
  test('malformed export error falls back to status for ' + kind, async ({ page }) => {
    const state = await interceptDownloads(page);
    await page.route(endpoint, route => route.fulfill({
      status: 503, contentType: 'application/json', body: JSON.stringify(body),
    }));
    await startExport(page);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('HTTP 503', { timeout: 2000 });
    await expect(alert).not.toContainText(/TypeError|fixture|object Object/);
    expect((await state.jsonValue()).created).toBe(0);
  });
}

test('fresh fixture session exports through the paired local API', async ({ page }) => {
  const state = await interceptDownloads(page);
  const response = page.waitForResponse(endpoint);
  await startExport(page);
  const result = await response;
  expect(result.status()).toBe(200);
  expect(result.headers()['cache-control']).toContain('no-store');
  expect((await result.json()).messages).toEqual([]);
  await expect.poll(() => state.evaluate(value => value.clicks)).toBe(1);
  await expect.poll(() => state.evaluate(value => value.revoked)).toBe(1);
});

test('pairing expiry cancels a held export and preserves the pairing warning', async ({ page }) => {
  const state = await interceptDownloads(page);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(endpoint, async route => {
    await gate;
    await route.fulfill({ json: fixture });
  });
  const request = page.waitForRequest(endpoint);
  const failed = page.waitForEvent('requestfailed', req => req.url().endsWith('/export'));
  try {
    await startExport(page);
    await request;
    await page.route('**/api/sessions/*', route => route.fulfill({ status: 401, json: {} }), { times: 1 });
    await page.locator('.session-row.active').click();
    await expect(page.getByRole('button', { name: 'Pair tab' })).toBeVisible();
    await failed;
    await expect(page.getByRole('alert')).toContainText('Pairing expired');
    expect((await state.jsonValue()).created).toBe(0);
  } finally {
    release();
  }
});

test('keyboard cancellation of a stalled export preserves focus and allows retry', async ({ page }) => {
  const state = await interceptDownloads(page);
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('unchanged draft');
  let reads = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route(endpoint, async route => {
    if (++reads === 1) await gate;
    await route.fulfill({ json: fixture });
  });
  const cancel = page.getByRole('button', { name: 'Cancel export' });
  try {
    await startExport(page);
    await expect.poll(() => reads).toBe(1);
    await expect(cancel).toBeVisible({ timeout: 2000 });
    const failed = page.waitForEvent('requestfailed', req => req.url().endsWith('/export'));
    await cancel.press('Enter');
    await failed;
    await expect(page.getByRole('button', { name: 'Session tools' })).toBeFocused();
    await expect(cancel).toHaveCount(0);
    await expect(input).toHaveValue('unchanged draft');
    expect((await state.jsonValue()).created).toBe(0);
    await startExport(page);
    await expect.poll(() => state.evaluate(value => value.clicks)).toBe(1);
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(2);
});

for (const outcome of ['success', 'failure', 'typing']) {
  test('export completion focus after ' + outcome, async ({ page }) => {
    await interceptDownloads(page);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route(endpoint, async route => {
      await gate;
      await route.fulfill(outcome === 'failure'
        ? { status: 503, json: { detail: 'Export unavailable' } }
        : { json: fixture });
    });
    const input = page.getByLabel('Message', { exact: true });
    const tools = page.getByRole('button', { name: 'Session tools' });
    const cancel = page.getByRole('button', { name: 'Cancel export' });
    try {
      await startExport(page);
      await cancel.focus();
      if (outcome === 'typing') await input.fill('still writing');
    } finally {
      release();
    }
    await expect(cancel).toHaveCount(0);
    await expect(outcome === 'typing' ? input : tools).toBeFocused({ timeout: 1500 });
    if (outcome === 'failure') {
      await page.getByRole('button', { name: 'Dismiss export error' }).press('Enter');
      await expect(tools).toBeFocused();
    }
  });
}
