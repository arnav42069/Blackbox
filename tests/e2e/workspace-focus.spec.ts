import { test, expect } from './helpers';

const phone = { width: 390, height: 844 };
const desktop = { width: 1400, height: 860 };

for (const [label, toggleName, resizeKey] of [
  ['Sessions', 'Sessions', 'ArrowRight'],
  ['Live Activity', 'Activity', 'ArrowLeft'],
] as const) {
  test(`docking ${label} preserves focus, drafts and saved width`, async ({ page }) => {
    await page.setViewportSize(desktop);
    const grip = page.getByRole('separator', { name: `Resize ${label}` });
    const before = Number(await grip.getAttribute('aria-valuenow'));
    await grip.press(resizeKey);
    await expect(grip).toHaveAttribute('aria-valuenow', String(before + 16));

    const input = page.getByLabel('Message', { exact: true });
    await input.fill('keep my draft');
    const toggle = page.getByRole('button', { name: toggleName, exact: true });
    const edge = page.getByRole('button', { name: `Open ${label}`, exact: true });
    const close = page.getByRole('complementary', { name: label }).getByRole('button', { name: 'Close' });
    for (const returnToComposer of [false, true]) {
      await page.setViewportSize(phone);
      await edge.press('Enter');
      await expect(close).toBeFocused();
      if (returnToComposer) await input.focus();
      await page.setViewportSize(desktop);
      await expect(grip).toHaveAttribute('aria-valuenow', String(before + 16));
      await expect(toggle).toBeInViewport();
      await expect(returnToComposer ? input : toggle).toBeFocused();
      await expect(input).toHaveValue('keep my draft');
    }
    await page.setViewportSize(phone);
    await expect(edge).toBeVisible();
  });
}

test('Escape dismisses Settings before the underlying Activity drawer', async ({ page }) => {
  await page.setViewportSize(phone);
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep this while reviewing settings');
  const drawer = page.getByRole('complementary', { name: 'Live activity' });
  await page.getByRole('button', { name: 'Open Live Activity' }).press('Enter');
  await expect(drawer.getByRole('button', { name: 'Close' })).toBeFocused();
  const settings = page.getByRole('button', { name: 'Settings', exact: true });
  await settings.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.getByLabel('Default model')).toBeFocused();
  await page.keyboard.down('Escape');
  try {
    await expect(dialog).toBeHidden();
    await expect(settings).toBeFocused();
    await expect(drawer).toBeVisible();
    await page.keyboard.down('Escape');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
    await expect(drawer).toBeVisible();
  } finally {
    await page.keyboard.up('Escape');
  }
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  await expect(settings).toBeFocused();
  await expect(input).toHaveValue('keep this while reviewing settings');
});
