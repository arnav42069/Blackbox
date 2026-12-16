import {test, expect} from './helpers';

for (const [name, pattern] of [
  ['Probe capabilities', '**/api/models/*/probe'],
  ['Check SSH profiles', '**/api/ssh-profiles'],
]) {
  test('Settings keeps keyboard focus during ' + name, async ({page}) => {
    let release!: () => void;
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
    } finally {
      release();
    }
  });
}
