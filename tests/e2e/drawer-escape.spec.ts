import {test, expect} from './helpers';

for (const side of ['sessions', 'activity']) {
  test('Escape is available as soon as the drawer receives focus for ' + side, async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    const opener = page.locator('#open-' + side + '-edge');
    const panel = page.locator('#workspace-' + side);
    await panel.locator('.drawer-close').evaluate(button => {
      button.addEventListener('focus', () => {
        button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
      }, {once: true});
    });
    await opener.press('Enter');
    await expect(panel).toBeHidden({timeout: 2000});
    await expect(opener).toBeFocused();
  });
}
