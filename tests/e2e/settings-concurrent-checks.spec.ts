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
