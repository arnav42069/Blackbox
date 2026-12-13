import type { Page } from '@playwright/test';
import { test, expect } from './helpers';

const image = {
  name: 'draft.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
};

async function attach(page: Page) {
  await page.locator('input[type=file]').setInputFiles(image);
  const preview = page.getByAltText('Preview draft.png');
  await expect(preview).toBeVisible();
  return preview;
}

test('refreshing the active row keeps an unsent image in its original session', async ({ page }) => {
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('draft with image');
  const preview = await attach(page);
  const url = await preview.getAttribute('src');
  expect(url).toBeTruthy();
  // On mobile, closing the drawer signals that selection has finished.
  await page.setViewportSize({ width: 390, height: 844 });
  const open = page.getByRole('button', { name: 'Open Sessions' });
  await open.click();
  const refreshed = page.waitForResponse('**/api/sessions/*');
  await page.locator('.session-row.active').click();
  expect((await refreshed).ok()).toBeTruthy();
  await expect(open).toBeVisible();
  await expect(input).toHaveValue('draft with image');
  await expect(preview).toHaveAttribute('src', url!);
  await open.click();
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(open).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(preview).toHaveCount(0);
  expect(sends).toBe(0);
});

test('attachments wait for the first session to load', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    await pending;
    await route.continue();
  }, { times: 1 });
  await page.reload();
  const attachButton = page.getByRole('button', { name: 'Attach images' });
  try {
    await expect(page.getByLabel('Message', { exact: true })).toBeDisabled();
    await page.locator('form.composer').evaluate(form => {
      const files = new DataTransfer();
      files.items.add(new File(['fixture'], 'early.png', { type: 'image/png' }));
      form.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
    });
    await expect.soft(attachButton).toBeDisabled({ timeout: 2000 });
    await expect(page.getByAltText('Preview early.png')).toHaveCount(0, { timeout: 2000 });
  } finally {
    release();
  }
  await expect(attachButton).toBeEnabled();
  await attach(page);
});

test('pending submission locks removal and a rejected send restores editing', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('draft to retry');
  const preview = await attach(page);
  const remove = page.getByRole('button', { name: 'Remove draft.png' });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/messages', async route => {
    await pending;
    await route.fulfill({ status: 409, json: { detail: 'Fixture rejected submission' } });
  });
  const submitted = page.waitForRequest('**/api/sessions/*/messages');
  try {
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await submitted;
    await expect(remove).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Fixture rejected submission');
  await expect(input).toHaveValue('draft to retry');
  await expect(preview).toBeVisible();
  await remove.click();
  await expect(preview).toHaveCount(0);
});

test('mixed paste respects the message limit without partially changing a draft', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  const limit = await input.evaluate(element => (element as HTMLTextAreaElement).maxLength);
  expect(limit).toBe(16000);
  const prefix = 'x'.repeat(limit - 4);
  await input.fill(prefix + 'ABCD');
  const prior = await attach(page);
  const priorURL = await prior.getAttribute('src');
  let submitted = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) submitted++;
  });
  async function paste(replacement: string) {
    await input.evaluate((element, { replacement, png }) => {
      const textarea = element as HTMLTextAreaElement;
      textarea.setSelectionRange(textarea.value.length - 4, textarea.value.length);
      const data = new DataTransfer();
      data.setData('text/plain', replacement);
      const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0));
      data.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
      textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, { replacement, png: image.buffer.toString('base64') });
  }

  await paste('12345');
  const pasted = page.getByAltText('Preview pasted.png');
  await expect.soft(page.getByRole('alert')).toContainText(/16,?000/);
  expect.soft((await input.inputValue()).length).toBe(limit);
  expect.soft(await pasted.count()).toBe(0);
  expect((await input.inputValue()) === prefix + 'ABCD').toBe(true);
  expect(await input.evaluate(element => {
    const textarea = element as HTMLTextAreaElement;
    return [textarea.selectionStart, textarea.selectionEnd];
  })).toEqual([limit - 4, limit]);
  await expect(prior).toHaveAttribute('src', priorURL!);
  await expect(pasted).toHaveCount(0);

  await paste('1234');
  await expect(pasted).toBeVisible();
  expect((await input.inputValue()) === prefix + '1234').toBe(true);
  await expect(prior).toHaveAttribute('src', priorURL!);
  expect(submitted).toBe(0);
});
