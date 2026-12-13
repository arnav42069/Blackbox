import { test, expect } from './helpers';

for (const target of ['session', 'session list']) {
  test('confirmed message survives a failed refresh of the ' + target, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('confirmed fixture');
    let posts = 0;
    let reads = 0;
    await page.route('**/api/sessions/*/messages', route => {
      posts++;
      return route.fulfill({ json: { run_id: 'confirmed' } });
    });
    const endpoint = target === 'session' ? '**/api/sessions/*' : '**/api/sessions';
    await page.route(endpoint, route => {
      if (route.request().method() !== 'GET') return route.continue();
      reads++;
      if (reads === 1) return route.fulfill({ status: 503, json: { detail: 'Refresh unavailable' } });
      return route.continue();
    });
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    const warning = page.getByRole('alert').filter({ hasText: 'Refresh unavailable' });
    await expect(warning).toBeVisible();
    await expect(input).toHaveValue('');
    expect(await warning.innerText()).toContain('Message saved');
    await expect(warning).toContainText('Could not refresh the ' + target + '.');
    await expect(warning).not.toContainText('Delivery is uncertain');
    expect(posts).toBe(1);

    await input.fill('next draft');
    const refreshed = page.waitForResponse('**/api/sessions');
    await warning.getByRole('button', { name: 'Refresh session', exact: true }).click();
    expect((await refreshed).ok()).toBeTruthy();
    await expect(warning).toHaveCount(0);
    await expect(input).toHaveValue('next draft');
    expect(reads).toBe(2);
    expect(posts).toBe(1);
  });
}

test('a delayed refresh failure cannot follow a user to another session', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep in original session');
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  await input.fill('confirmed fixture');
  let posts = 0;
  await page.route('**/api/sessions/*/messages', route => {
    posts++;
    return route.fulfill({ json: { run_id: 'confirmed' } });
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*', async route => {
    await gate;
    await route.fulfill({ status: 503, json: { detail: 'Stale refresh' } });
  }, { times: 1 });
  const held = page.waitForRequest('**/api/sessions/*');
  try {
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await held;
    await page.locator('.session-row').nth(1).click();
    await expect(input).toHaveValue('keep in original session');
  } finally {
    release();
  }
  await expect(input).toBeEditable();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(input).toHaveValue('keep in original session');
  expect(posts).toBe(1);
});

test('pairing expiry takes priority after a confirmed message', async ({ page }) => {
  await page.getByLabel('Message', { exact: true }).fill('confirmed fixture');
  let posts = 0;
  await page.route('**/api/sessions/*/messages', route => {
    posts++;
    return route.fulfill({ json: { run_id: 'confirmed' } });
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({ status: 401, json: { detail: 'Pair this tab' } }), { times: 1 });
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Pairing expired');
  await expect(page.getByRole('button', { name: 'Pair tab' })).toBeVisible();
  await expect(page.getByText('Message saved', { exact: false })).toHaveCount(0);
  expect(posts).toBe(1);
});
