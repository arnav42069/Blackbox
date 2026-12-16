import type {Locator} from '@playwright/test';
import {test, expect} from './helpers';

async function protectedEscape(target: Locator, composing: boolean) {
  await target.evaluate(async (element, composing) => {
    const event = new KeyboardEvent('keydown', {
      key: 'Escape', bubbles: true, cancelable: true, isComposing: composing,
    });
    if (!composing) event.preventDefault();
    element.dispatchEvent(event);
    await new Promise(resolve => requestAnimationFrame(resolve));
  }, composing);
  await expect(target).toBeFocused();
}

for (const composing of [true, false]) {
  const reason = composing ? 'composing' : 'already handled';
  test(reason + ' Escape preserves unsaved Settings edits', async ({page}) => {
    const settings = page.getByRole('button', {name: 'Settings', exact: true});
    await settings.press('Enter');
    const dialog = page.getByRole('dialog', {name: 'Settings'});
    await expect(dialog.getByLabel('Default model')).toBeFocused();
    const field = dialog.getByLabel('Retention days');
    await field.fill('23');
    await protectedEscape(field, composing);
    await expect(field).toHaveValue('23');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(settings).toBeFocused();
  });

  test(reason + ' Escape leaves the drawer and composer intact', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.locator('#open-activity-edge').press('Enter');
    const drawer = page.locator('#workspace-activity');
    await expect(drawer.locator('.drawer-close')).toBeFocused();
    const input = page.getByLabel('Message', {exact: true});
    await input.fill('draft');
    await protectedEscape(input, composing);
    await expect(drawer).toBeVisible();
    await expect(input).toHaveValue('draft');
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(input).toBeFocused();
  });
}

test('composing Escape leaves terminal metadata open', async ({page}) => {
  const trigger = page.getByRole('button', {name: 'Terminal / Chat', exact: true});
  await trigger.press('Enter');
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await protectedEscape(trigger, true);
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();
});
