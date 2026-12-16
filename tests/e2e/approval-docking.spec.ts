import {test, expect} from './helpers';

test('docking automatic Activity moves focus from hidden Close to the toolbar', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.getByLabel('Message', {exact: true}).fill('Execute local diagnostics for memory.');
  await page.getByRole('button', {name: 'RUN', exact: true}).click();
  const close = page.locator('#workspace-activity .drawer-close');
  const approve = page.getByRole('button', {name: 'Approve once'});
  await expect(approve).toBeVisible();
  await close.focus();
  await expect(close).toBeFocused();
  await page.setViewportSize({width: 1440, height: 900});
  await expect(close).toBeHidden();
  await expect(page.locator('.panel-toggle[aria-controls="workspace-activity"]')).toBeFocused();
  await expect(approve).toBeVisible();
});

test('Escape preserves focus moved outside automatic Activity', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await page.getByLabel('Message', {exact: true}).fill('Execute local diagnostics for memory.');
  await page.getByRole('button', {name: 'RUN', exact: true}).click();
  const close = page.locator('#workspace-activity .drawer-close');
  await expect(page.getByRole('button', {name: 'Approve once'})).toBeVisible();
  await close.focus();
  await expect(close).toBeFocused();
  const terminal = page.getByRole('button', {name: 'Terminal / Chat', exact: true});
  await terminal.focus();
  await expect(terminal).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(close).toBeHidden();
  await expect(terminal).toBeFocused();
  await expect(page.getByRole('button', {name: 'Awaiting approval'})).toBeVisible();
});
