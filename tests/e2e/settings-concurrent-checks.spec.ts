import {test, expect} from './helpers';

test('stopping a model check leaves the pending profile list read intact', async ({page}) => {
  let finishList!: () => void;
  let finishModel!: () => void;
  const list = new Promise<void>(resolve => { finishList = resolve; });
  const model = new Promise<void>(resolve => { finishModel = resolve; });
  await page.route('**/api/ssh-profiles', async route => {
    await list;
    await route.fulfill({json: []});
  });
  await page.route('**/api/models/*/probe', async route => {
    await model;
    await route.fulfill({json: {}});
  });
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Settings'});
  const profiles = dialog.getByRole('button', {name: 'Check SSH profiles'});
  try {
    await profiles.press('Enter');
    await expect(profiles).toBeDisabled();
    await dialog.getByRole('button', {name: 'Probe capabilities'}).press('Enter');
    await dialog.getByRole('button', {name: 'Stop waiting'}).press('Enter');
    await expect(profiles).toBeDisabled();
    finishList();
    await expect(dialog.getByText('No SSH profiles configured.')).toBeVisible();
    await expect(dialog.getByText(/Stopped waiting/)).toBeVisible();
  } finally {
    finishList();
    finishModel();
  }
});

test('profile timeout preserves a pending model check and unsaved preferences', async ({page}) => {
  await page.clock.install();
  let writes = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', route => {
    if (route.request().method() === 'GET') return route.continue();
    writes++;
    return route.abort();
  });
  for (const path of ['ssh-profiles', 'models/*/probe']) {
    await page.route('**/api/' + path, async route => {
      await held;
      await route.fulfill({json: []});
    });
  }
  await page.getByRole('button', {name: 'Settings', exact: true}).press('Enter');
  const dialog = page.getByRole('dialog', {name: 'Settings'});
  const retention = dialog.getByLabel('Retention days');
  const check = dialog.getByRole('button', {name: 'Probe capabilities'});
  const profiles = dialog.getByRole('button', {name: 'Check SSH profiles'});
  try {
    await retention.fill('23');
    await Promise.all([page.waitForRequest('**/api/ssh-profiles'), profiles.press('Enter')]);
    await Promise.all([page.waitForRequest('**/api/models/*/probe'), check.press('Enter')]);
    await page.clock.fastForward(16000);
    await expect(dialog.getByRole('alert').filter({hasText: 'timed out'})).toBeVisible();
    await expect(profiles).toBeEnabled();
    await expect(check).toBeDisabled();
    await dialog.getByRole('button', {name: 'Stop waiting'}).press('Enter');
    await expect(check).toBeFocused();
    await expect(retention).toHaveValue('23');
    await expect(dialog.getByRole('button', {name: 'Save settings'})).toBeEnabled();
    expect(writes).toBe(0);
  } finally {
    release();
  }
});
