import {test, expect} from './helpers';

test('Settings accepts Escape as soon as its first control receives focus', async ({page}) => {
  const settings = page.getByRole('button', {name: 'Settings', exact: true});
  await page.evaluate(() => {
    function escapeOnEntry(event: FocusEvent) {
      const control = event.target;
      if (!(control instanceof HTMLElement) || !control.closest('[role="dialog"]')) return;
      document.removeEventListener('focusin', escapeOnEntry);
      control.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'Escape', bubbles: true, cancelable: true,
      }));
      document.body.dataset.enteredSettings = 'true';
    }
    document.addEventListener('focusin', escapeOnEntry);
  });
  await settings.press('Enter');
  await expect(page.locator('body')).toHaveAttribute('data-entered-settings', 'true');
  await expect(page.getByRole('dialog', {name: 'Settings'})).toBeHidden();
  await expect(settings).toBeFocused();
});
