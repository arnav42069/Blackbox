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

test('a cancelled default check cannot overwrite the session model result', async ({page}) => {
  await page.route('**/api/config', async route => {
    const response = await route.fetch();
    await route.fulfill({json:{...await response.json(), model:'alternate:4b'}});
  });
  let catalogs = 0;
  await page.route('**/api/models', async route => {
    catalogs++;
    const response = await route.fetch();
    await route.fulfill({json:[...await response.json(), {name:'alternate:4b'}]});
  });
  await page.reload();
  await expect(page.getByLabel('Model', {exact:true})).toHaveValue('fixture:4b');
  await page.getByRole('button', {name:'Settings', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Settings'});
  const check = dialog.getByRole('button', {name:'Probe capabilities'});
  const session = dialog.getByRole('button', {name:'Use session model for probe'});
  const probes: string[] = [];
  let writes = 0;
  page.on('request', request => { if (request.method() === 'PATCH') writes++; });
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let finished!: () => void;
  const late = new Promise<void>(resolve => { finished = resolve; });
  await page.route('**/api/models/*/probe', async route => {
    const first = probes.length === 0;
    probes.push(decodeURIComponent(new URL(route.request().url()).pathname));
    if (first) await held;
    try {
      await route.fulfill({json:{vision:!first, tools:true, structured:true}});
    } finally {
      if (first) finished();
    }
  });
  try {
    await dialog.getByRole('button', {name:'Use default model for probe'}).press('Enter');
    await check.press('Enter');
    await expect.poll(() => probes.length).toBe(1);
    await expect(session).toBeDisabled();
    await dialog.getByRole('button', {name:'Stop waiting'}).press('Enter');
    await expect(check).toBeFocused();
    await session.press('Enter');
    await check.press('Enter');
    await expect(dialog.getByRole('status')).toContainText('Vision verified');
    await expect(check).toBeEnabled();
  } finally { release(); }
  await late;
  await expect(check).toHaveAccessibleDescription('Probe model fixture:4b');
  await expect(dialog.getByRole('status')).toContainText('Vision verified');
  expect(probes).toEqual(['/api/models/alternate:4b/probe', '/api/models/fixture:4b/probe']);
  expect({catalogs,writes}).toEqual({catalogs:2,writes:0});
});

test('an unlisted default stays selected until explicitly changed', async ({page}) => {
  let writes = 0;
  page.on('request', request => { if (request.method() === 'PATCH') writes++; });
  await page.route('**/api/config', async route => {
    const response = await route.fetch();
    await route.fulfill({json:{...await response.json(), model:'absent:4b'}});
  });
  await page.reload();
  await page.getByRole('button', {name:'Settings', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Settings'});
  const model = dialog.getByRole('combobox', {name:'Default model', exact:true});
  await expect(model).toHaveValue('absent:4b');
  await expect(model).toHaveAccessibleDescription(/absent from the current model list/);
  await model.selectOption('fixture:4b');
  await expect(model).toHaveAccessibleDescription('');
  const retention = dialog.getByLabel('Retention days');
  await retention.fill('23');
  await dialog.getByRole('button', {name:'Restore saved default absent:4b'}).press('Enter');
  await expect(model).toBeFocused();
  await expect(model).toHaveValue('absent:4b');
  await expect(retention).toHaveValue('23');
  await expect(dialog.getByRole('button', {name:'Probe capabilities'}))
    .toHaveAccessibleDescription('Probe model absent:4b');
  await model.selectOption('fixture:4b');
  await page.route('**/api/models/*/probe', route =>
    route.fulfill({json:{vision:true, tools:true, structured:true}}));
  await page.route('**/api/models', route => route.fulfill({json:[]}), {times:1});
  const check = dialog.getByRole('button', {name:'Probe capabilities'});
  await check.click();
  await expect(model).toHaveAccessibleDescription(/availability is unknown/);
  await expect(model).toHaveValue('fixture:4b');
  await check.click();
  await expect(model).toHaveAccessibleDescription('');
  await expect(model).toHaveValue('fixture:4b');
  expect(writes).toBe(0);
});

for (const restore of [false, true]) {
  test('save an unlisted default after ' + (restore ? 'restoring' : 'replacing') + ' it', async ({page}) => {
    const writes: unknown[] = [];
    await page.route('**/api/config', async route => {
      if (route.request().method() === 'PATCH') {
        const json = route.request().postDataJSON();
        writes.push(json);
        return route.fulfill({json});
      }
      const response = await route.fetch();
      await route.fulfill({json:{...await response.json(), model:'absent:4b'}});
    });
    await page.route('**/api/models', route =>
      route.fulfill({json:[{name:'fixture:4b'}, {name:'alternate:4b'}]}));
    await page.reload();
    const session = page.getByLabel('Model', {exact:true});
    await expect(session).toHaveValue('fixture:4b');
    await page.getByRole('button', {name:'Settings', exact:true}).click();
    const dialog = page.getByRole('dialog', {name:'Settings'});
    await dialog.getByLabel('Retention days').fill('23');
    await dialog.getByLabel('Default model').selectOption('alternate:4b');
    if (restore) await dialog.getByRole('button', {name:'Restore saved default absent:4b'}).click();
    expect(writes).toHaveLength(0);
    await dialog.getByRole('button', {name:'Save settings'}).click();
    await expect(dialog).toBeHidden();
    expect(writes).toEqual([expect.objectContaining({
      model:restore ? 'absent:4b' : 'alternate:4b', retention_days:23,
    })]);
    await expect(session).toHaveValue('fixture:4b');
  });
}
