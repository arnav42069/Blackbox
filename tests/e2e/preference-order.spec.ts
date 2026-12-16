import {test, expect} from './helpers';

for (const last of ['settings', 'disable', 'offline', 'expired', 'malformed']) {
  test('overlapping preferences with final response ' + last, async ({page}) => {
    let prefs: any;
    let reads = 0;
    let saves = 0;
    let disables = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/config', async route => {
      if (route.request().method() === 'GET') {
        reads++;
        if (reads === 2) {
          if (last === 'expired') return route.fulfill({status: 401, json: {detail: 'Pair again'}});
          if (last === 'offline') return route.abort('connectionreset');
          if (last === 'malformed') return route.fulfill({json: {ez: false}});
        }
        if (!prefs) prefs = {...await (await route.fetch()).json(), ez: true, visual_effects: false};
        return route.fulfill({json: prefs});
      }
      const saved = route.request().postDataJSON();
      saves++;
      await held;
      return route.fulfill({json: saved});
    });
    await page.route('**/api/config/ez', async route => {
      disables++;
      expect(route.request().postDataJSON()).toEqual({enabled: false});
      const receipt = {...prefs, ez: false, visual_effects: last === 'settings'};
      prefs = {...receipt, visual_effects: true};
      if (last === 'disable') await page.getByText('Saving settings…', {exact: true}).waitFor({state:'hidden'});
      return route.fulfill({json: receipt});
    });
    await page.reload();
    const disable = page.getByRole('button', {name: 'Disable EZ mode'});
    const dialog = page.getByRole('dialog', {name: 'Settings'});
    await expect(disable).toBeVisible();
    await page.getByRole('button', {name: 'Settings', exact: true}).click();
    await dialog.getByLabel('Subtle header texture').check();
    if (last === 'disable') await dialog.getByRole('checkbox', {name: /EZ/}).uncheck();
    try {
      await dialog.getByRole('button', {name: 'Save settings'}).click();
      await expect.poll(() => saves).toBe(1);
      await page.keyboard.press('Escape');
      await disable.click();
      await expect.poll(() => disables).toBe(1);
      if (last !== 'disable') {
        await expect(page.getByText('Verifying settings…', {exact: true})).toBeVisible();
        await expect(disable).toBeDisabled();
        await disable.press('Enter');
      }
      if (last === 'disable') {
        release();
        await expect(page.getByText('Saving settings…', {exact: true})).toBeHidden();
      }
    } finally {
      release();
    }
    if (last === 'expired') {
      await expect(page.locator('.pair-screen')).toBeVisible();
      await expect(disable).toHaveCount(0);
    } else if (last === 'offline' || last === 'malformed') {
      await expect(page.getByText(/Could not verify current settings/)).toBeVisible();
      await expect(disable).toBeEnabled();
      await expect(page.getByRole('button', {name: 'Settings', exact: true})).toBeDisabled();
    } else {
      await expect(disable).toBeHidden();
      await expect(page.locator('main')).toHaveClass(/effects/);
    }
    expect(reads).toBe(2);
    if (last === 'offline' || last === 'malformed') {
      const retry = page.getByRole('button', {name: 'Check current settings'});
      await retry.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
      await expect(retry).toHaveCount(0);
      await expect(page.getByRole('button', {name: 'Settings', exact: true})).toBeEnabled();
      await expect(page.locator('main')).toHaveClass(/effects/);
      expect(reads).toBe(3);
    }
    expect([saves, disables]).toEqual([1, 1]);
  });
}
