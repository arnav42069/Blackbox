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
