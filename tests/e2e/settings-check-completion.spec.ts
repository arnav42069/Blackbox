import {test, expect} from './helpers';

for (const status of [200, 503]) {
  for (const moved of [false, true]) {
    test(`model check ${status} completion ` + (moved ? 'preserves moved focus' : 'replaces focused Stop waiting'), async ({page}) => {
      let release!: () => void;
      const held = new Promise<void>(resolve => { release = resolve; });
      await page.route('**/api/models/*/probe', async route => {
        await held;
        await route.fulfill({status, json: status === 200 ? {vision: true, tools: true, structured: true} : {}});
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
      if (status === 200) await expect(dialog.getByRole('status')).toContainText('Vision');
      await expect(moved ? field : check).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
    });
  }
}
