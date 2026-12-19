import {test, expect} from './helpers';

for (const stage of ['check', 'refresh']) {
  test('stop waiting during ' + stage + ' preserves Settings edits and allows retry', async ({page}) => {
    await page.getByRole('button', {name: 'Settings', exact: true}).press('Enter');
    const dialog = page.getByRole('dialog', {name: 'Settings'});
    const retention = dialog.getByLabel('Retention days');
    const check = dialog.getByRole('button', {name: 'Probe capabilities'});
    const save = dialog.getByRole('button', {name: 'Save settings'});
    await retention.fill('23');
    let sent = 0;
    let started!: () => void;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { started = resolve; });
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/models/*/probe', async route => {
      if (++sent === 1 && stage === 'check') {
        started();
        await held;
      }
      await route.fulfill({json: {vision: true, tools: true, structured: true}});
    });
    if (stage === 'refresh') {
      await page.route('**/api/preflight', async route => {
        started();
        await held;
        await route.fulfill({status: 503, json: {}});
      }, {times: 1});
    }
    try {
      await check.press('Enter');
      await pending;
      await expect(save).toBeDisabled();
      const aborted = page.waitForEvent('requestfailed', request =>
        request.url().endsWith(stage === 'check' ? '/probe' : '/preflight'));
      await dialog.getByRole('button', {name: 'Stop waiting'}).press('Enter');
      await aborted;
      await expect(check).toBeFocused();
      await expect(retention).toHaveValue('23');
      await expect(save).toBeEnabled();
      await expect(dialog.getByRole('status')).toContainText(
        stage === 'check' ? 'may still be running' : 'refresh cancelled');
      expect(sent).toBe(1);
    } finally {
      release();
    }
    await check.press('Enter');
    await expect.poll(() => sent).toBe(2);
    await expect(check).toBeEnabled();
    await expect(dialog.getByRole('status')).toContainText('Vision');
    await expect(retention).toHaveValue('23');
  });
}

test('retry a failed model list refresh without repeating the check', async ({page}) => {
  await page.getByRole('button', {name:'Settings', exact:true}).click();
  const dialog = page.getByRole('dialog', {name:'Settings'});
  let probes = 0;
  await page.route('**/api/models/*/probe', route => {
    probes++;
    return route.fulfill({json:{vision:true, tools:true, structured:true}});
  });
  await page.route('**/api/preflight', route => route.fulfill({status:503,json:{}}), {times:1});
  const check = dialog.getByRole('button', {name:'Probe capabilities'});
  await check.press('Enter');
  await expect(dialog.getByRole('alert').filter({hasText:'Model list refresh failed'})).toContainText('Model list refresh failed');
  const retry = dialog.getByRole('button', {name:'Retry model list refresh'});
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/models', async route => {
    await held;
    await route.fulfill({json:[]});
  }, {times:1});
  try {
    const pending = page.waitForRequest('**/api/models');
    await retry.press('Enter');
    await pending;
    await expect(dialog.getByRole('status')).toContainText('Refreshing model list');
    await expect(check).toBeDisabled();
    const aborted = page.waitForEvent('requestfailed', r => r.url().endsWith('/api/models'));
    await dialog.getByRole('button', {name:'Stop waiting'}).press('Enter');
    await aborted;
    await expect(check).toBeFocused();
    await expect(dialog.getByRole('status')).toContainText('Vision verified');
    await expect(dialog.getByRole('status')).toContainText('refresh cancelled');
  } finally { release(); }
  const read = page.waitForResponse('**/api/models');
  await retry.press('Enter');
  await read;
  await expect(check).toBeFocused();
  await expect(retry).toHaveCount(0);
  await expect(dialog.getByRole('alert').filter({hasText:'Model list refresh failed'})).toHaveCount(0);
  await expect(dialog.getByRole('status')).toContainText('Vision verified');
  expect(probes).toBe(1);
});
