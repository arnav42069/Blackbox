import type { Page } from '@playwright/test';
import { test, expect } from './helpers';

const code = '  x < 2 && y > 3\n  "sample"  ';
const markdown = '**Example**\n\n~~~js\n' + code + '\n~~~\n';

async function openMessages(page: Page, lastContent = markdown) {
  await page.route('**/api/sessions/*/attachments/fixture', route => route.fulfill({
    contentType: 'image/png',
    body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
  }));
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const session = await response.json();
    session.messages = ['', '~~~\n   \n~~~', lastContent].map((content, index) => ({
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

test('typing skips unchanged Markdown and new content is still sanitized', async ({ page }) => {
  const count = await page.evaluateHandle(() => {
    let parses = 0;
    const parse = DOMParser.prototype.parseFromString;
    DOMParser.prototype.parseFromString = function (source, type) {
      if (String(source).includes('FixtureMarker')) parses++;
      return parse.call(this, source, type);
    };
    return () => parses;
  });
  const message = (await openMessages(page, '**FixtureMarker**')).last();
  await expect(message.locator('strong')).toHaveText('FixtureMarker');
  const baseline = await count.evaluate(read => read());
  expect(baseline).toBeGreaterThan(0);
  const input = page.getByLabel('Message', { exact: true });
  await input.pressSequentially('draft');
  await expect(input).toHaveValue('draft');
  await page.evaluate(() => new Promise(requestAnimationFrame));
  const extra = await count.evaluate(read => read()) - baseline;
  await openMessages(page, '**FixtureMarker changed** <input type="text">');
  await expect(message.locator('strong')).toHaveText('FixtureMarker changed');
  await expect(message.locator('input')).toHaveCount(0);
  expect(extra).toBe(0);
});

test('code buttons describe their position and preserve keyboard focus', async ({ page }) => {
  const writes = await page.evaluateHandle(() => {
    const values: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async writeText(text: string) { values.push(text); },
    } });
    return values;
  });
  const message = (await openMessages(page, markdown + '\n~~~js\nsecond\n~~~')).last();
  const buttons = message.getByRole('button', { name: 'Copy code', exact: true });
  await expect(buttons).toHaveCount(2);
  await expect(buttons.first()).toHaveAccessibleDescription('Code block 1');
  await expect(buttons.last()).toHaveAccessibleDescription('Code block 2');
  await buttons.first().press('Enter');
  await expect(message.getByRole('status')).toHaveText('Copied');
  await expect(buttons.first()).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(buttons.last()).toBeFocused();
  await page.keyboard.press('Space');
  await expect.poll(() => writes.jsonValue()).toEqual([code, 'second']);
  await expect(buttons.last()).toBeFocused();
});

test('wide code scrolls with the keyboard inside a narrow message', async ({ page }) => {
  const message = (await openMessages(page, '~~~\n' + 'example'.repeat(80) + '\n~~~')).last();
  await page.setViewportSize({ width: 390, height: 844 });
  const pre = message.locator('pre');
  await expect(pre).toBeVisible();
  expect(await pre.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await message.getByRole('button', { name: 'Copy code' }).focus();
  await page.keyboard.press('Tab');
  await expect(pre).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => pre.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('wide tables scroll by keyboard and short tables add no tab stop', async ({ page }) => {
  const content = [
    '[Before](#before)', '', '| Item '.repeat(24) + '|', '| --- '.repeat(24) + '|',
    '| value '.repeat(24) + '|', '',
    '[Between](#between)', '', '| Short |', '| --- |', '| ok |',
  ].join('\n');
  const message = (await openMessages(page, content)).last();
  await page.setViewportSize({ width: 390, height: 844 });
  const tables = message.getByRole('table');
  await expect(tables).toHaveCount(2);
  const wide = tables.first();
  expect(await wide.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  await message.getByRole('link', { name: 'Before' }).focus();
  await page.keyboard.press('Tab');
  await expect(wide).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => wide.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.keyboard.press('Tab');
  await expect(message.getByRole('link', { name: 'Between' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(message.getByRole('button', { name: 'Copy message' })).toBeFocused();
});
