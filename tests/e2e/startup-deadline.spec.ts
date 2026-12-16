import {test, expect} from './helpers';

for (const path of ['config', 'preflight', 'models']) {
  test('stalled startup recovers by keyboard without writes for ' + path, async ({page}) => {
    let reads = 0;
    let posts = 0;
    let lists = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.clock.install();
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        posts++;
        return route.abort();
      }
      lists++;
      await route.continue();
    });
    await page.route('**/api/' + path, async route => {
      if (++reads === 1) {
        await held;
        return route.fulfill({json: []});
      }
      await route.fallback();
    });
    try {
      await page.reload();
      await expect.poll(() => reads).toBe(1);
      await page.clock.fastForward(16000);
      const reconnect = page.getByRole('button', {name: 'Reconnect workspace'});
      await expect(reconnect).toBeEnabled();
      expect(lists).toBe(0);
      await reconnect.press('Enter');
      await expect(page.locator('.session-row.active')).toHaveCount(1);
      await expect(page.getByLabel('Message', {exact: true})).toBeFocused();
      expect(reads).toBe(2);
      expect(lists).toBe(1);
    } finally {
      release();
    }
    expect(posts).toBe(0);
  });
}

test('pairing expiry cancels an obsolete startup configuration read', async ({page}) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await page.route('**/api/config', async route => {
    await held;
    await route.fulfill({json: {}});
  });
  await page.route('**/api/sessions', route => {
    requests++;
    return route.abort();
  });
  const started = page.waitForRequest(r => r.url().endsWith('/api/config'));
  const cancelled = page.waitForEvent('requestfailed', {
    predicate: r => r.url().endsWith('/api/config'), timeout: 5000
  });
  try {
    await page.reload();
    await started;
    await page.evaluate(() => window.dispatchEvent(new Event('blackbox-pairing-expired')));
    await expect(page.locator('.pair-screen')).toBeVisible();
    await cancelled;
  } finally {
    release();
  }
  await expect(page.getByRole('button', {name: 'Reconnect workspace'})).toHaveCount(0);
  expect(requests).toBe(0);
});
