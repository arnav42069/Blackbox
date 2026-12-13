import type { Page, Response } from '@playwright/test';
import { test, expect } from './helpers';

function gate() {
  let open!: () => void;
  const ready = new Promise<void>(resolve => { open = resolve; });
  return { ready, open };
}

async function addSession(page: Page) {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(rows).toHaveCount(count + 1);
  await expect(rows.first()).toHaveClass(/active/);
}

async function rendered(page: Page, response: Response | null) {
  if (!response) throw new Error('Expected the delayed request to finish');
  await response.finished();
  // Let the response handler and Preact's queued updates reach the screen.
  await page.evaluate(() => new Promise<void>(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

for (const staleStatus of [200, 503]) {
  test(`later session selection wins over a delayed ${staleStatus}`, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    const rows = page.locator('.session-row');
    await input.fill('Hello from the older conversation');
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await expect(page.locator('.chat .pane-title')).toContainText('Completed');
    await expect(rows.first()).toContainText('Hello from the older conversation');
    await addSession(page);
    await input.fill('newer conversation draft');
    await addSession(page);
    const held = gate(), release = gate();
    await page.route('**/api/sessions/*', async route => {
      const snapshot = await route.fetch();
      held.open();
      await release.ready;
      await route.fulfill(staleStatus === 200 ? { response: snapshot }
        : { status: 503, json: { detail: 'Superseded selection' } });
    }, { times: 1 });
    const older = page.waitForRequest('**/api/sessions/*');
    try {
      await rows.nth(2).click();
      await held.ready;
      await rows.nth(1).click();
      await expect(rows.nth(1)).toHaveClass(/active/);
      await expect(input).toHaveValue('newer conversation draft');
    } finally {
      release.open();
    }
    const response = await (await older).response();
    expect(response?.status()).toBe(staleStatus);
    await rendered(page, response);
    await expect(rows.nth(1)).toHaveClass(/active/);
    await expect(input).toHaveValue('newer conversation draft');
    await expect(page.locator('.activity-log')).toContainText('Idle // no tools executed');
    await expect(page.getByRole('alert')).toHaveCount(0);

    await page.route('**/api/sessions/*', route =>
      route.fulfill({ status: 503, json: { detail: 'Current selection failed' } }), { times: 1 });
    await rows.nth(2).click();
    await expect(page.getByRole('alert')).toContainText('Current selection failed');
    await expect(input).toHaveValue('newer conversation draft');
    await rows.nth(2).click();
    await expect(rows.nth(2)).toHaveClass(/active/);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
}

// A stopped synthetic request reliably triggers a background list refresh
// after the composer has finished sending.
for (const action of ['create', 'delete'] as const) {
  test(`a stale list cannot undo session ${action}`, async ({ page }) => {
    const rows = page.locator('.session-row');
    const input = page.getByLabel('Message', { exact: true });
    await addSession(page);
    const count = await rows.count();
    await input.fill('slow request');
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await expect(rows.first()).toContainText('slow request');
    await expect(input).toBeEnabled();
    const held = gate(), release = gate();
    let captured = false;
    let removed = '';
    await page.route('**/api/sessions', async route => {
      if (route.request().method() !== 'GET') return route.continue();
      if (!captured) {
        captured = true;
        const snapshot = await route.fetch();
        held.open();
        await release.ready;
        return route.fulfill({ response: snapshot });
      }
      if (!removed) return route.continue();
      const list = await (await route.fetch()).json();
      return route.fulfill({ json: list.filter((s: { id: string }) => s.id !== removed) });
    });
    const request = page.waitForRequest('**/api/sessions');
    try {
      await page.getByRole('button', { name: 'STOP', exact: true }).click();
      await held.ready;
      if (action === 'create') {
        await addSession(page);
      } else {
        await page.route('**/api/sessions/*', route => {
          if (route.request().method() !== 'DELETE') return route.continue();
          removed = new URL(route.request().url()).pathname.split('/').pop()!;
          return route.fulfill({ json: { ok: true } });
        });
        await page.getByRole('button', { name: 'Session tools' }).click();
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: 'Delete session' }).click();
        await expect(rows).toHaveCount(count - 1);
        await expect(rows.first()).toHaveClass(/active/);
      }
      await input.fill('keep this draft');
    } finally {
      release.open();
    }
    await rendered(page, await (await request).response());
    await expect(rows).toHaveCount(count + (action === 'create' ? 1 : -1));
    await expect(page.locator('.session-row.active')).toHaveCount(1);
    await expect(rows.first()).toHaveClass(/active/);
    await expect(input).toHaveValue('keep this draft');
  });
}

test('a delayed creation does not displace a subsequent explicit selection', async ({ page }) => {
  const rows = page.locator('.session-row');
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('draft before creation');
  await addSession(page);
  const count = await rows.count();
  await input.fill('another draft');
  const held = gate(), release = gate();
  await page.route('**/api/sessions', async route => {
    const created = await route.fetch();
    held.open();
    await release.ready;
    await route.fulfill({ response: created });
  }, { times: 1 });
  let automaticLoads = 0;
  let manualChoiceFinished = false;
  page.on('request', request => {
    if (manualChoiceFinished && /^\/api\/sessions\/[^/]+$/.test(new URL(request.url()).pathname)) automaticLoads++;
  });
  try {
    await page.getByRole('button', { name: '+ New session' }).click();
    await held.ready;
    await rows.nth(1).click();
    await expect(input).toHaveValue('draft before creation');
    manualChoiceFinished = true;
  } finally {
    release.open();
  }
  await expect(rows).toHaveCount(count + 1);
  manualChoiceFinished = false;
  expect(automaticLoads).toBe(0);
  await expect(rows.nth(2)).toHaveClass(/active/);
  await expect(input).toHaveValue('draft before creation');
  await rows.nth(1).click();
  await expect(input).toHaveValue('another draft');
  await rows.first().click();
  await expect(input).toHaveValue('');
});
