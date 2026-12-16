import {test, expect} from './helpers';

for (const moved of [false, true]) {
  test('model check completion ' + (moved ? 'preserves moved focus' : 'replaces focused Stop waiting'), async ({page}) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/models/*/probe', async route => {
      await held;
      await route.fulfill({status: 503, json: {}});
    });
    await page.getByRole('button', {name: 'Settings', exact: true}).press('Enter');
    const dialog = page.getByRole('dialog', {name: 'Settings'});
    const check = dialog.getByRole('button', {name: 'Probe capabilities'});
    const stop = dialog.getByRole('button', {name: 'Stop waiting'});
    const field = dialog.getByLabel('Retention days');
    try {
      await check.press('Enter');
      await stop.focus();
      await expect(stop).toBeFocused();
      if (moved) {
        await field.focus();
        await expect(field).toBeFocused();
      }
    } finally {
      release();
    }
    await expect(stop).toBeHidden();
    await expect(moved ? field : check).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
}
