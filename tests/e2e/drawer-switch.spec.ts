import {test, expect} from './helpers';

test('automatic Activity preserves keyboard access when replacing Sessions', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/messages', async route => {
    await held;
    await route.continue();
  });
  const sessions = page.locator('#open-sessions-edge');
  try {
    await page.getByLabel('Message', {exact: true}).fill('Execute local diagnostics for memory.');
    await page.getByRole('button', {name: 'RUN', exact: true}).click();
    await sessions.press('Enter');
    await expect(page.locator('#workspace-sessions .drawer-close')).toBeFocused();
  } finally {
    release();
  }
  await expect(page.getByRole('button', {name: 'Approve once'})).toBeVisible();
  await expect(sessions).toBeFocused();
});
