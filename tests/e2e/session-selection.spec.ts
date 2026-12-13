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

async function rendered(page: Page, response: Promise<Response>) {
  await (await response).finished();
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
    await rendered(page, Promise.resolve(response!));
    await expect(rows.nth(1)).toHaveClass(/active/);
    await expect(input).toHaveValue('newer conversation draft');
    await expect(page.locator('.activity-log')).toContainText('Idle // no tools executed');
    await expect(page.getByRole('alert')).toHaveCount(0);

    await page.route('**/api/sessions/*', route =>
      route.fulfill({ status: 503, json: { detail: 'Current selection failed' } }), { times: 1 });
    await rows.nth(2).click();
    await expect(page.getByRole('alert')).toContainText('Current selection failed');
    await expect(input).toHaveValue('newer conversation draft');
  });
}
