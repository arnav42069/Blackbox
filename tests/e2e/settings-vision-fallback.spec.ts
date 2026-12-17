import {test, expect} from './helpers';

for (const clear of [false, true]) {
  test('unverified saved vision fallback can be ' + (clear ? 'cleared' : 'preserved'), async ({page}) => {
    const writes: unknown[] = [];
    await page.route('**/api/config', async route => {
      if (route.request().method() === 'PATCH') {
        const json = route.request().postDataJSON();
        writes.push(json.vision_model);
        return route.fulfill({json});
      }
      const response = await route.fetch();
      await route.fulfill({json: {...await response.json(), vision_model:'saved:4b'}});
    });
    await page.route('**/api/models', route => route.fulfill({json: [
      {name:'fixture:4b', vision:true}, ...(clear ? [{name:'saved:4b', vision:false}] : []),
    ]}));
    await page.reload();
    await page.getByRole('button', {name:'Settings', exact:true}).click();
    const fallback = page.getByLabel('Vision fallback model');
    await expect(fallback).toHaveValue('saved:4b');
    await expect(fallback.locator('option:checked:disabled')).toHaveCount(1);
    await expect(fallback.locator('option:checked')).toContainText('not verified');
    await expect(fallback.locator('option:enabled')).toHaveCount(2);
    if (clear) await fallback.selectOption('');
    await page.getByLabel('Retention days').fill('23');
    await page.getByRole('button', {name:'Save settings'}).click();
    await expect(fallback).toBeHidden();
    expect(writes).toEqual([clear ? null : 'saved:4b']);
  });
}
