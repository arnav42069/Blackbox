import {test, expect, rePairFixture} from './helpers';

for (const side of ['activity', 'sessions']) {
  test('pairing again starts with a closed ' + side + ' drawer', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    const opener = page.locator('#open-' + side + '-edge');
    const panel = page.locator('#workspace-' + side);
    await opener.press('Enter');
    await expect(panel.locator('.drawer-close')).toBeFocused();
    await page.evaluate(() => window.dispatchEvent(new Event('blackbox-pairing-expired')));
    await rePairFixture(page);
    await expect(panel).toBeHidden();
    await opener.press('Enter');
    await expect(panel.locator('.drawer-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  });
}
