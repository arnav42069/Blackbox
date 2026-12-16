import {test, expect} from './helpers';

test('required numeric drafts stay empty until retyped and save as numbers', async ({page}) => {
  const writes: unknown[] = [];
  await page.route('**/api/config', route => {
    if (route.request().method() !== 'PATCH') return route.continue();
    const json = route.request().postDataJSON();
    writes.push(json);
    return route.fulfill({json});
  });
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Settings'});
  const save = dialog.getByRole('button', {name: 'Save settings'});
  for (const [label, replacement] of [['Context tokens', '4096'], ['Tool budget', '8'], ['Retention days', '29']]) {
    const field = dialog.getByLabel(label);
    await field.fill('');
    await save.click();
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('');
    expect(writes).toHaveLength(0);
    await field.pressSequentially(replacement);
    await expect(field).toHaveValue(replacement);
  }
  await dialog.getByLabel('Output token limit').fill('');
  await save.click();
  await expect(dialog).toBeHidden();
  expect(writes).toEqual([expect.objectContaining({
    num_ctx: 4096, max_tool_calls: 8, retention_days: 29, num_predict: null,
  })]);
});
