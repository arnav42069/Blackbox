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
