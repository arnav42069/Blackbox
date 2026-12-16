import {test, expect} from './helpers';

test('invalid profile responses preserve Settings edits and permit retry', async ({page}) => {
  const errors: Error[] = [];
  page.on('pageerror', error => errors.push(error));
  const valid = {name: 'fixture', host: 'example.invalid', port: 22};
  const invalid = [{}, null, [null], [valid, {}], [{...valid, port: '22'}],
    [{...valid, name: ' '}], [{...valid, host: {}}], [valid, valid]];
  const responses = [...invalid, [valid]];
  await page.route('**/api/ssh-profiles', route => route.fulfill({
    body: JSON.stringify(responses.shift()), contentType: 'application/json',
  }));
  await page.getByRole('button', {name: 'Settings', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Settings'});
  const retention = dialog.getByLabel('Retention days');
  await retention.fill('23');
  const read = dialog.getByRole('button', {name: 'Check SSH profiles'});
  const warning = dialog.getByRole('alert').filter({hasText: 'Invalid profile list'});
  for (const _ of invalid) {
    const received = page.waitForResponse('**/api/ssh-profiles');
    await read.press('Enter');
    await received;
    await expect(read).toBeEnabled();
    await expect(warning).toBeVisible();
    await expect(dialog.getByText(/example\.invalid/)).toHaveCount(0);
    await expect(retention).toHaveValue('23');
  }
  await read.press('Enter');
  await expect(dialog.getByText('fixture: example.invalid:22')).toBeVisible();
  await expect(warning).toHaveCount(0);
  expect(errors).toHaveLength(0);
});
