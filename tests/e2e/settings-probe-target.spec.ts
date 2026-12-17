import {test, expect} from './helpers';

test('check the only installed default without replacing a missing session model', async ({page}) => {
  const probes: string[] = [];
  let writes = 0;
  page.on('request', request => { if (request.method() === 'PATCH') writes++; });
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const session = await response.json();
    if (session.model) session.model = 'removed:4b';
    await route.fulfill({json:session});
  });
  await page.route('**/api/models/*/probe', route => {
    probes.push(decodeURIComponent(new URL(route.request().url()).pathname));
    return route.fulfill({json:{vision:true, tools:true, structured:true}});
  });
  await page.reload();
  const draft = page.getByLabel('Message', {exact:true});
  await draft.fill('retain draft');
  await page.getByRole('button', {name:'Settings', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Settings'});
  const probe = dialog.getByRole('button', {name:'Probe capabilities'});
  await expect(dialog.getByLabel('Default model').locator('option')).toHaveCount(1);
  await expect(probe).toHaveAccessibleDescription('Probe model removed:4b');
  await dialog.getByRole('button', {name:'Use default model for probe'}).press('Enter');
  await expect(probe).toHaveAccessibleDescription('Probe model fixture:4b');
  expect(probes).toEqual([]);
  await probe.press('Enter');
  await expect(dialog.getByRole('status').filter({hasText:'Vision verified'})).toBeVisible();
  await expect(probe).toBeEnabled();
  await dialog.getByRole('button', {name:'Use session model for probe'}).press('Enter');
  await expect(probe).toHaveAccessibleDescription('Probe model removed:4b');
  await expect(dialog.getByText(/Vision verified/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByLabel('Model', {exact:true})).toHaveValue('removed:4b');
  await expect(draft).toHaveValue('retain draft');
  expect(probes).toEqual(['/api/models/fixture:4b/probe']);
  expect(writes).toBe(0);
});
