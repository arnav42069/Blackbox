import type { Page } from '@playwright/test';
import { test, expect } from './helpers';

const finished = {
  type: 'tool_finished', tool_id: 'sample', name: 'fixture', status: 'success',
  ts: 1, event_id: 1, stdout: 'synthetic output',
};

async function openActivity(page: Page, event = finished) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const session = await response.json();
    session.events = [event, { ...event, tool_id: "other", event_id: event.event_id + 1 }];
    await route.fulfill({ response, json: session });
  }, { times: 1 });
  await page.locator('.session-row.active').click();
  const cards = page.locator('.tool-card.success');
  await expect(cards).toHaveCount(2);
  return cards;
}

test('evidence copy handles missing and denied clipboard before a successful retry', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.name));
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });
  });
  const cards = await openActivity(page);
  const copy = cards.first().getByRole('button', { name: 'Copy evidence' });
  const status = cards.first().getByRole('status');
  await copy.click();
  expect(errors).toEqual([]);
  await expect(status).toHaveText('Copy failed');
  const writes = await page.evaluateHandle(() => {
    const values: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async writeText(text: string) {
        values.push(text);
        if (values.length === 1) throw new Error('private exception detail');
      },
    } });
    return values;
  });
  await copy.press('Enter');
  await expect.poll(async () => (await writes.jsonValue()).length).toBe(1);
  await expect(status).toHaveText('Copy failed');
  await expect(page.getByText('private exception detail', { exact: false })).toHaveCount(0);
  await copy.press('Space');
  await expect(status).toHaveText('Evidence copied');
  await expect(copy).toBeFocused();
  await expect(cards.last()).not.toContainText('Evidence copied');
  const evidence = { id: 'sample', chunks: '', commands: [], ...finished };
  expect((await writes.jsonValue()).map(text => JSON.parse(text))).toEqual([evidence, evidence]);
  expect(errors).toEqual([]);
});

test('late evidence feedback cannot follow a changed card or session', async ({ page }) => {
  const pending = await page.evaluateHandle(() => {
    const releases: Array<() => void> = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText: () => new Promise<void>(resolve => releases.push(resolve)),
    } });
    return releases;
  });
  const cards = await openActivity(page);
  const copy = cards.first().getByRole('button', { name: 'Copy evidence' });
  const updated = { ...finished, event_id: 3, stdout: 'updated output' };
  await copy.click();
  await openActivity(page, updated);
  await expect(cards.first()).toContainText('updated output');
  await pending.evaluate(async releases => {
    releases[0]();
    await new Promise(requestAnimationFrame);
  });
  await expect(cards.first().getByRole('status')).toBeEmpty();
  await copy.click();
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(cards).toHaveCount(0);
  await openActivity(page, updated);
  await pending.evaluate(async releases => {
    releases[1]();
    await new Promise(requestAnimationFrame);
  });
  await expect(cards.first().getByRole('status')).toBeEmpty();
});
