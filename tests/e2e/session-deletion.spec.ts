import type { Page } from '@playwright/test';
import { test, expect, rePairFixture } from './helpers';

async function confirmDeletion(page: Page) {
  await page.getByRole('button', { name: 'Session tools' }).click();
  page.once('dialog', async dialog => {
    expect(dialog.type()).toBe('confirm');
    await dialog.accept();
  });
  await page.getByRole('button', { name: 'Delete session' }).click();
}

for (const accepted of [true, false]) {
  test(accepted ? 'confirmed deletion clears private drafts despite list failure'
    : 'rejected deletion preserves draft and preview', async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('Hello from the deletion fixture');
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await expect(page.locator('.chat .pane-title')).toContainText('Completed');
    await expect(page.locator('.session-row.active')).toContainText('Hello from the deletion fixture');
    const activity = page.locator('.activity-log');
    await expect(activity).not.toContainText('Idle // no tools executed');
    await input.fill('unsent note');
    await page.locator('input[type=file]').setInputFiles({
      name: 'draft.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
    });
    const preview = page.getByAltText('Preview draft.png');
    await expect(preview).toBeVisible();
    // Observe disposal directly. The app's connection policy restricts blob fetches.
    const disposal = await preview.evaluateHandle(image => {
      const src = (image as HTMLImageElement).src;
      const state = { revoked: false };
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = url => {
        if (url === src) state.revoked = true;
        revoke(url);
      };
      return state;
    });
    const count = await page.locator('.session-row').count();
    let deletes = 0;
    await page.route('**/api/sessions/*', route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      deletes++;
      return route.fulfill(accepted ? { json: { ok: true } } : { status: 409, json: { detail: 'Session busy' } });
    });
    await page.route('**/api/sessions', route => route.fulfill({ status: 503, json: { detail: 'List unavailable' } }));
    await confirmDeletion(page);
    await expect(page.getByRole('alert')).toContainText(accepted ? 'List unavailable' : 'Session busy');
    expect(deletes).toBe(1);
    await expect(input).toHaveValue(accepted ? '' : 'unsent note');
    await expect(preview).toHaveCount(accepted ? 0 : 1);
    expect(await disposal.evaluate(state => state.revoked)).toBe(accepted);
    if (accepted) await expect(activity).toContainText('Idle // no tools executed');
    else await expect(activity).not.toContainText('Idle // no tools executed');
    await expect(page.locator('.session-row')).toHaveCount(count - Number(accepted));
    await expect(page.locator('.session-row.active')).toHaveCount(accepted ? 0 : 1);
  });
}

test('late deletion response keeps the newly selected session and draft', async ({ page }) => {
  const rows = page.locator('.session-row');
  const originalCount = await rows.count();
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(rows).toHaveCount(originalCount + 1);
  await expect(rows.first()).toHaveClass(/active/);

  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let deletes = 0;
  await page.route('**/api/sessions/*', async route => {
    if (route.request().method() !== 'DELETE') return route.continue();
    deletes++;
    await delayed;
    await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/sessions', route => route.fulfill({ status: 503, json: { detail: 'List unavailable' } }));
  const input = page.getByLabel('Message', { exact: true });
  try {
    await confirmDeletion(page);
    await expect.poll(() => deletes).toBe(1);
    await rows.nth(1).click();
    await expect(rows.nth(1)).toHaveClass(/active/);
    await input.fill('new session draft');
  } finally {
    release();
  }
  await expect(rows).toHaveCount(originalCount);
  await expect(rows.first()).toHaveClass(/active/);
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('new session draft');
  expect(deletes).toBe(1);
});

for (const empty of [false, true]) {
  test(`successful deletion selects a ${empty ? 'new' : 'remaining'} session`, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    const rows = page.locator('.session-row');
    const originalCount = await rows.count();
    await input.fill('prior draft');
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect(rows).toHaveCount(originalCount + 1);
    await expect(rows.first()).toHaveClass(/active/);
    await expect(input).toHaveValue('');
    await input.fill('deleted draft');

    let removed = '';
    let created = 0;
    await page.route('**/api/sessions/*', route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      removed = new URL(route.request().url()).pathname.split('/').pop()!;
      return route.fulfill({ json: { ok: true } });
    });
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        created++;
        return route.continue();
      }
      const response = await route.fetch();
      const remaining = (await response.json()).filter((s: { id: string }) => s.id !== removed);
      await route.fulfill({ json: empty ? remaining.slice(0, created) : remaining });
    });

    await confirmDeletion(page);
    await expect(rows).toHaveCount(empty ? 1 : originalCount);
    await expect(rows.first()).toHaveClass(/active/);
    await expect(input).toHaveValue(empty ? '' : 'prior draft');
    await expect(input).toBeEnabled();
    expect(removed).toBeTruthy();
    expect(created).toBe(empty ? 1 : 0);
  });
}

for (const [kind, receipt] of [
  ['negative', { ok: false }], ['missing', {}], ['nonboolean', { ok: 'true' }], ['null', null],
] as const) {
  test('unconfirmed deletion retains the draft for a ' + kind + ' receipt', async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('unsent note');
    await page.locator('input[type=file]').setInputFiles({
      name: 'draft.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
    });
    const preview = page.getByAltText('Preview draft.png');
    await expect(preview).toBeVisible();
    const rows = page.locator('.session-row');
    const count = await rows.count();
    let deletes = 0;
    let followups = 0;
    await page.route('**/api/sessions/*', route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      deletes++;
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify(receipt) });
    });
    await page.route('**/api/sessions', route => {
      followups++;
      return route.abort();
    });
    await confirmDeletion(page);
    await expect(page.getByRole('alert')).toContainText('Delivery is uncertain', { timeout: 2500 });
    await expect(input).toHaveValue('unsent note');
    await expect(preview).toBeVisible();
    await expect(rows).toHaveCount(count);
    await expect(page.locator('.session-row.active')).toHaveCount(1);
    expect(deletes).toBe(1);
    expect(followups).toBe(0);
  });
}

test('pending deletion protects the draft and restores editing on rejection', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  const run = page.getByRole('button', { name: 'RUN', exact: true });
  const attach = page.getByRole('button', { name: 'Attach images' });
  const tools = page.getByRole('button', { name: 'Session tools' });
  await input.fill('unsent draft');
  await expect(run).toBeEnabled();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let deletes = 0;
  await page.route('**/api/sessions/*', async route => {
    if (route.request().method() !== 'DELETE') return route.continue();
    deletes++;
    await gate;
    await route.fulfill({ status: 409, json: { detail: 'Still in use' } });
  });
  try {
    await page.getByRole('button', { name: 'Session tools' }).click();
    const accept = async (dialog: import('@playwright/test').Dialog) => {
      expect(dialog.type()).toBe('confirm');
      await dialog.accept();
    };
    page.on('dialog', accept);
    try {
      await page.getByRole('button', { name: 'Delete session' }).evaluate((button: HTMLButtonElement) => {
        button.click();
        button.click();
      });
    } finally {
      page.off('dialog', accept);
    }
    await expect.poll(() => deletes).toBe(1);
    await expect(input).toBeDisabled({ timeout: 2000 });
    await expect(run).toBeDisabled();
    await expect(attach).toBeDisabled();
    await expect(tools).toBeDisabled();
    await expect(page.getByRole('status').filter({ hasText: 'Deleting session' })).toBeVisible();
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Still in use');
  await expect(input).toBeEditable();
  await expect(input).toHaveValue('unsent draft');
  await expect(run).toBeEnabled();
  await expect(attach).toBeEnabled();
  await expect(tools).toBeEnabled();
  expect(deletes).toBe(1);
});

for (const empty of [true, false]) {
  test('deletion recovery refreshes only reads with ' + (empty ? 'no rows' : 'a remaining row'), async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('other draft');
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect(input).toHaveValue('');
    await input.fill('discard on confirmation');
    let deletes = 0;
    let creates = 0;
    let lists = 0;
    let removed = '';
    await page.route('**/api/sessions/*', route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      deletes++;
      removed = new URL(route.request().url()).pathname.split('/').pop()!;
      return route.fulfill({ json: { ok: true } });
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/sessions', async route => {
      if (route.request().method() !== 'GET') {
        creates++;
        return route.abort();
      }
      const attempt = ++lists;
      if (attempt === 2) await gate;
      if (attempt < 3) return route.fulfill({ status: 503, json: { detail: 'Unavailable ' + attempt } });
      const response = await route.fetch();
      const rows = (await response.json()).filter((row: { id: string }) => row.id !== removed);
      await route.fulfill({ json: empty ? [] : rows });
    });
    await confirmDeletion(page);
    const warning = page.getByRole('alert').filter({ hasText: 'Session deleted' });
    await expect(warning).toContainText('Unavailable 1', { timeout: 2000 });
    await expect(input).toHaveValue('');
    const refresh = warning.getByRole('button', { name: 'Refresh session list' });
    try {
      await refresh.press('Enter');
      await expect.poll(() => lists).toBe(2);
      await expect(refresh).toBeFocused({ timeout: 1500 });
      await refresh.evaluate(button => (button as HTMLButtonElement).click());
      await expect(refresh).toBeDisabled({ timeout: 1500 });
    } finally {
      release();
    }
    await expect(warning).toContainText('Unavailable 2');
    await expect(refresh).toBeFocused();
    await refresh.press('Enter');
    await expect(warning).toHaveCount(0);
    if (empty) await expect(page.locator('.session-row')).toHaveCount(0);
    else await expect(input).toHaveValue('other draft');
    await expect(empty ? page.getByRole('button', { name: 'Sessions', exact: true }) : input).toBeFocused();
    expect(lists).toBe(3);
    expect(deletes).toBe(1);
    expect(creates).toBe(0);
  });
}

test('stale list after confirmed deletion cannot reopen the removed session', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('remaining draft');
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  let removed = '';
  let deletes = 0;
  let reopened = 0;
  await page.route('**/api/sessions/*', route => {
    const sid = new URL(route.request().url()).pathname.split('/').pop()!;
    if (route.request().method() === 'DELETE') {
      deletes++;
      removed = sid;
      return route.fulfill({ json: { ok: true } });
    }
    if (sid === removed) reopened++;
    return route.continue();
  });
  // The synthetic deletion leaves the fixture server's first row stale.
  await confirmDeletion(page);
  await expect(input).toHaveValue('remaining draft', { timeout: 2500 });
  expect(reopened).toBe(0);
  expect(deletes).toBe(1);
});

test('stale list containing only the removed row does not create a session', async ({ page }) => {
  let removed = '';
  let creates = 0;
  let reads = 0;
  await page.route('**/api/sessions/*', route => {
    if (route.request().method() !== 'DELETE') return route.continue();
    removed = new URL(route.request().url()).pathname.split('/').pop()!;
    return route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/sessions', route => {
    if (route.request().method() !== 'GET') {
      creates++;
      return route.abort();
    }
    return route.fulfill({ json: ++reads === 1 ? [{ id: removed }] : [] });
  });
  await confirmDeletion(page);
  await expect(page.getByRole('alert')).toContainText('out of date');
  await page.getByRole('button', { name: 'Refresh session list' }).click();
  await expect(page.locator('.session-row')).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(reads).toBe(2);
  expect(creates).toBe(0);
});

for (const status of [200, 409]) {
  test('expired deletion preserves a re-paired draft ' + status, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('pending draft');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let deletions = 0;
    await page.route('**/api/sessions/*', async route => {
      if (route.request().method() !== 'DELETE') return route.continue();
      deletions++;
      await held;
      await route.fulfill({ status, json: status === 200
        ? { ok: true } : { detail: 'Expired rejection' } });
    });
    const settled = page.waitForResponse(r => r.request().method() === 'DELETE');
    try {
      await confirmDeletion(page);
      await expect.poll(() => deletions).toBe(1);
      await page.route('**/api/sessions/*', route =>
        route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
      await page.locator('.session-row.active').click();
      await rePairFixture(page);
      await expect(input).toBeEditable({ timeout: 2000 });
      await expect(input).toHaveValue('pending draft');
      await input.fill('new draft');
    } finally {
      release();
    }
    await (await settled).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(input).toHaveValue('new draft');
    await expect(page.getByText('Expired rejection', { exact: false })).toHaveCount(0);
    expect(deletions).toBe(1);
  });
}
