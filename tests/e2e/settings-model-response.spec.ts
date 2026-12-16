import {test, expect} from './helpers';

test('malformed model checks cannot display partial verification or refresh the catalog', async ({page}) => {
  const valid = {vision: true, tools: true, structured: true};
  const invalid = [
    {vision: true}, null, [], {...valid, tools: 'true'}, {...valid, structured: null},
    {...valid, diagnostics: []}, {...valid, vision: false, diagnostics: {vision: {message: {}}}},
  ];
  const responses = [...invalid, valid];
  let refreshes = 0;
  await page.getByRole('button', {name: 'Settings', exact: true}).press('Enter');
  await page.route('**/api/models/*/probe', route => route.fulfill({
    body: JSON.stringify(responses.shift()), contentType: 'application/json',
  }));
  await page.route('**/api/preflight', route => {
    refreshes++;
    return route.continue();
  });
  const dialog = page.getByRole('dialog', {name: 'Settings'});
  const retention = dialog.getByLabel('Retention days');
  const check = dialog.getByRole('button', {name: 'Probe capabilities'});
  const error = dialog.getByRole('alert').filter({hasText: 'Invalid model check response'});
  await retention.fill('23');
  for (const _ of invalid) {
    const response = page.waitForResponse('**/api/models/*/probe');
    await check.press('Enter');
    await response;
    await expect(check).toBeEnabled();
    await expect(error).toBeVisible();
    await expect(dialog.getByRole('status')).toHaveCount(0);
    await expect(retention).toHaveValue('23');
    expect(refreshes).toBe(0);
  }
  await check.press('Enter');
  await expect(dialog.getByRole('status')).toContainText('Vision verified');
  await expect(check).toBeEnabled();
  await expect(error).toHaveCount(0);
  expect(refreshes).toBe(1);
});
