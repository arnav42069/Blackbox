import {test, expect} from './helpers';

for (const [first, second] of [['sessions', 'activity'], ['activity', 'sessions']]) {
  test('keyboard switch from ' + first + ' to ' + second, async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    const destination = page.locator('#open-' + second + '-edge');
    const original = page.locator('#workspace-' + first);
    await page.locator('#open-' + first + '-edge').press('Enter');
    await expect(original.locator('.drawer-close')).toBeFocused();
    await destination.press('Enter');
    await expect(original).toBeHidden();
    await expect(page.locator('#workspace-' + second + ' .drawer-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(destination).toBeFocused();
  });
}

for (const origin of ['drawer', 'terminal']) {
  test('automatic Activity preserves keyboard access when replacing Sessions from ' + origin, async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/sessions/*/messages', async route => {
      await held;
      await route.continue();
    });
    const sessions = page.locator('#open-sessions-edge');
    const terminal = page.getByRole('button', {name: 'Terminal / Chat', exact: true});
    try {
      await page.getByLabel('Message', {exact: true}).fill('Execute local diagnostics for memory.');
      await page.getByRole('button', {name: 'RUN', exact: true}).click();
      await sessions.press('Enter');
      await expect(page.locator('#workspace-sessions .drawer-close')).toBeFocused();
      if (origin === 'terminal') {
        await terminal.focus();
        await expect(terminal).toBeFocused();
      }
    } finally {
      release();
    }
    await expect(page.getByRole('button', {name: 'Approve once'})).toBeVisible();
    await expect(origin === 'terminal' ? terminal : sessions).toBeFocused();
  });
}
