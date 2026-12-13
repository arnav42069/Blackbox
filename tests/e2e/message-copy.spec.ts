import type { Page } from '@playwright/test';
import { test, expect } from './helpers';

const code = '  x < 2 && y > 3\n  "sample"  ';
const markdown = '**Example**\n\n~~~js\n' + code + '\n~~~\n';

async function openMessages(page: Page) {
  await page.route('**/api/sessions/*/attachments/fixture', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const session = await response.json();
    session.messages = ['', '~~~\n   \n~~~', markdown].map((content, index) => ({
      id: 'fixture-' + index, role: 'user', content, metadata: {}, created_at: index + 1,
      attachment_ids: index === 0 ? ['fixture'] : [],
    }));
    await route.fulfill({ response, json: session });
  }, { times: 1 });
  await page.locator('.session-row.active').click();
  const messages = page.locator('.message.user');
  await expect(messages).toHaveCount(3);
  return messages;
}

test('blank actions cannot clear the clipboard and denied copy can be retried', async ({ page }) => {
  const writes = await page.evaluateHandle(() => {
    const values: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async writeText(text: string) {
        values.push(text);
        if (values.length === 1) throw new Error('Denied');
      },
    } });
    return values;
  });
  const messages = await openMessages(page);
  await expect(messages.first().getByRole('img')).toBeVisible();
  await expect(messages.first().getByRole('button', { name: 'Copy message' })).toHaveCount(0);
  await expect(messages.nth(1).locator('pre code')).toHaveCount(1);
  await expect(messages.nth(1).getByRole('button', { name: 'Copy code' })).toHaveCount(0);
  expect(await writes.jsonValue()).toEqual([]);
  const message = messages.last();
  const copy = message.getByRole('button', { name: 'Copy message' });
  await copy.click();
  await expect(message.getByRole('status')).toHaveText('Copy failed');
  await copy.click();
  await expect(message.getByRole('status')).toHaveText('Copied');
  await message.getByRole('button', { name: 'Copy code' }).click();
  expect(await writes.jsonValue()).toEqual([markdown, markdown, code]);
});

test('late copy failure cannot replace a newer successful copy notice', async ({ page }) => {
  const pending = await page.evaluateHandle(() => {
    let rejectFirst!: () => void;
    const first = new Promise<void>((_, reject) => { rejectFirst = () => reject(new Error('Denied')); });
    let calls = 0;
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      writeText() { return ++calls === 1 ? first : Promise.resolve(); },
    } });
    return { rejectFirst, calls: () => calls };
  });
  const message = (await openMessages(page)).last();
  await message.getByRole('button', { name: 'Copy message' }).click();
  await message.getByRole('button', { name: 'Copy code' }).click();
  await expect(message.getByRole('status')).toHaveText('Copied');
  await pending.evaluate(async state => {
    state.rejectFirst();
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  expect(await pending.evaluate(state => state.calls())).toBe(2);
  await expect(message.getByRole('status')).toHaveText('Copied');
});
