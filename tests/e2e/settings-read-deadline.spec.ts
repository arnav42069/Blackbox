import {test, expect} from './helpers';

test('a stalled Settings list read times out and a retry can finish', async ({page}) => {
  await page.clock.install();
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/ssh-profiles', async route => {
    if (++reads === 1) await held;
    await route.fulfill({json: []});
  });
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Settings'});
  const read = dialog.getByRole('button', {name: 'Check SSH profiles'});
  const retention = dialog.getByLabel('Retention days');
  await retention.fill('23');
  try {
    await read.press('Enter');
    await expect.poll(() => reads).toBe(1);
    await page.clock.fastForward(16000);
    const error = dialog.getByRole('alert').filter({hasText: 'timed out'});
    await expect(error).toBeVisible();
    await expect(retention).toHaveValue('23');
    await read.press('Enter');
    await expect(dialog.getByText('No SSH profiles configured.')).toBeVisible();
    await expect(error).toHaveCount(0);
    expect(reads).toBe(2);
  } finally {
    release();
  }
});
