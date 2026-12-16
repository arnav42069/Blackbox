import {test, expect} from './helpers';

for (const last of ['settings', 'disable', 'offline', 'expired', 'malformed', 'extra', 'conflict', 'retry conflict']) {
  test('overlapping preferences with final response ' + last, async ({page}) => {
    let finishRetry!: () => void;
    const retryGate = new Promise<void>(resolve => { finishRetry = resolve; });
    let prefs: any;
    let reads = 0;
    let saves = 0;
    let disables = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/config', async route => {
      if (route.request().method() === 'GET') {
        reads++;
        if (reads === 3 && last === 'malformed') await retryGate;
        if (reads === 2) {
          if (last === 'expired') return route.fulfill({status: 401, json: {detail: 'Pair again'}});
          if (last === 'offline' || last === 'retry conflict') return route.abort('connectionreset');
          if (last === 'extra') return route.fulfill({json: {...prefs, unexpected: true}});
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
      prefs = {...receipt, visual_effects: true, ez: disables === 1 && last.endsWith('conflict')};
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
    if (last.endsWith('conflict')) {
      if (last === 'retry conflict') await page.getByRole('button', {name: 'Check current settings'}).click();
      const warning = page.getByText(/EZ mode is still enabled/);
      await expect(warning).toBeVisible();
      await expect(disable).toBeEnabled();
      expect(disables).toBe(1);
      await disable.click();
      await expect(disable).toHaveCount(0);
      await expect(warning).toHaveCount(0);
      expect([saves, disables]).toEqual([1, 2]);
      expect(reads).toBe(last === 'retry conflict' ? 3 : 2);
      return;
    }
    if (last === 'expired') {
      await expect(page.locator('.pair-screen')).toBeVisible();
      await expect(disable).toHaveCount(0);
    } else if (['offline', 'malformed', 'extra'].includes(last)) {
      await expect(page.getByText(/Could not verify current settings/)).toBeVisible();
      await expect(disable).toBeEnabled();
      await expect(page.getByRole('button', {name: 'Settings', exact: true})).toBeDisabled();
    } else {
      await expect(disable).toBeHidden();
      await expect(page.locator('main')).toHaveClass(/effects/);
    }
    expect(reads).toBe(2);
    if (['offline', 'malformed', 'extra'].includes(last)) {
      const retry = page.getByRole('button', {name: 'Check current settings'});
      await retry.focus();
      await retry.evaluate((button: HTMLButtonElement) => { button.click(); button.click(); });
      const activity = page.getByRole('button', {name: 'Activity', exact: true});
      try {
        if (last === 'malformed') await activity.focus();
      } finally {
        finishRetry();
      }
      await expect(retry).toHaveCount(0);
      await expect(page.getByRole('button', {name: 'Settings', exact: true})).toBeEnabled();
      await expect(page.locator('main')).toHaveClass(/effects/);
      if (last === 'malformed') {
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await expect(activity).toBeFocused();
      } else {
        await expect(page.getByRole('button', {name: 'Settings', exact: true})).toBeFocused();
      }
      expect(reads).toBe(3);
    }
    expect([saves, disables]).toEqual([1, 1]);
  });
}

for (const outcome of ['lost', 'invalid', 'offline', 'stalled']) {
  test('standalone disable checks current state after ' + outcome, async ({page}) => {
    let prefs: any;
    let reads = 0;
    let writes = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/config', async route => {
      expect(route.request().method()).toBe('GET');
      if (++reads === 1) prefs = {...await (await route.fetch()).json(), ez: true};
      if (reads === 2) {
        await held;
        if (outcome === 'offline') return route.abort('connectionreset');
      }
      await route.fulfill({json: prefs});
    });
    await page.route('**/api/config/ez', async route => {
      writes++;
      prefs.ez = false;
      if (outcome === 'invalid') return route.fulfill({json: {ez: false}});
      await route.abort('connectionreset');
    });
    await page.reload();
    if (outcome === 'stalled') await page.clock.install();
    const open = page.getByRole('button', {name: 'Settings', exact: true});
    const disable = page.getByRole('button', {name: 'Disable EZ mode'});
    try {
      await disable.click();
      await expect.poll(() => reads).toBe(2);
      await expect(open).toBeDisabled();
      if (outcome === 'stalled') {
        await page.clock.fastForward(16000);
        await expect(page.getByRole('button', {name: 'Check current settings'})).toBeVisible();
      }
      await open.press('Enter');
      await expect(page.getByRole('dialog', {name: 'Settings'})).toHaveCount(0);
    } finally {
      release();
    }
    if (outcome === 'offline' || outcome === 'stalled') {
      await expect(disable).toBeEnabled();
      await page.getByRole('button', {name: 'Check current settings'}).click();
    }
    await expect(disable).toHaveCount(0);
    await open.click();
    await expect(page.getByRole('checkbox', {name: /EZ/})).not.toBeChecked();
    expect(writes).toBe(1);
    expect(reads).toBe(outcome === 'offline' || outcome === 'stalled' ? 3 : 2);
  });
}
