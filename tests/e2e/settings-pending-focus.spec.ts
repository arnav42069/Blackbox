import {test, expect, rePairFixture} from './helpers';

for (const [name, pattern] of [
  ['Probe capabilities', '**/api/models/*/probe'],
  ['Check SSH profiles', '**/api/ssh-profiles'],
]) {
  test('Settings keeps keyboard focus during ' + name, async ({page}) => {
    let release!: () => void;
    let cancelled = false;
    page.on('requestfailed', request => {
      if (request.url().endsWith('/probe') || request.url().endsWith('/ssh-profiles')) cancelled = true;
    });
    const hold = new Promise<void>(resolve => { release = resolve; });
    await page.route(pattern, async route => {
      await hold;
      await route.fulfill({status: 503, json: {}});
    });
    const settings = page.getByRole('button', {name: 'Settings', exact: true});
    await settings.press('Enter');
    const dialog = page.getByRole('dialog', {name: 'Settings'});
    const action = dialog.getByRole('button', {name});
    try {
      await action.press('Enter');
      await expect(action).toBeDisabled();
      await expect(dialog.getByRole('button', {name: 'Cancel'})).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(settings).toBeFocused();
      await expect.poll(() => cancelled).toBe(true);
    } finally {
      release();
    }
  });
}

test('pairing expiry cancels an open model check before Settings reopens', async ({page}) => {
  let release!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/models/*/probe', async route => {
    await hold;
    await route.fulfill({json: {}});
  });
  const settings = page.getByRole('button', {name: 'Settings', exact: true});
  const probe = page.getByRole('button', {name: 'Probe capabilities'});
  await settings.press('Enter');
  const failed = page.waitForEvent('requestfailed', request => request.url().endsWith('/probe'));
  try {
    await probe.press('Enter');
    await expect(probe).toBeDisabled();
    await page.evaluate(() => window.dispatchEvent(new Event('blackbox-pairing-expired')));
    await rePairFixture(page);
    await failed;
  } finally {
    release();
  }
  await settings.press('Enter');
  await expect(probe).toBeEnabled();
});
