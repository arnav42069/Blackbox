import type { Locator, Page } from '@playwright/test';
import { test, expect } from './helpers';

async function bounds(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function drag(page: Page, divider: Locator, delta: number) {
  const box = await bounds(divider);
  const x = box.x + box.width / 2;
  const y = box.y + 100;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + delta, y, { steps: 5 });
  await page.mouse.up();
}

test('independent resize, drag collapse, reopen and terminal-only workspace', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const left = page.getByLabel('Sessions', { exact: true });
  const right = page.getByLabel('Live activity', { exact: true });
  const chat = page.getByLabel('Chat', { exact: true });
  const leftGrip = page.getByRole('separator', { name: 'Resize Sessions' });
  const rightGrip = page.getByRole('separator', { name: 'Resize Live Activity' });
  const leftButton = page.getByRole('button', { name: 'Sessions', exact: true });
  const rightButton = page.getByRole('button', { name: 'Activity', exact: true });
  const leftStart = (await bounds(left)).width;
  const rightStart = (await bounds(right)).width;
  const chatStart = (await bounds(chat)).width;

  await drag(page, leftGrip, 56);
  await expect.poll(async () => (await bounds(left)).width).toBe(leftStart + 56);
  expect((await bounds(right)).width).toBe(rightStart);
  await drag(page, rightGrip, -64);
  await expect.poll(async () => (await bounds(right)).width).toBe(rightStart + 64);
  expect((await bounds(chat)).width).toBe(chatStart - 120);

  await drag(page, leftGrip, -230);
  await expect(left).toBeHidden();
  await leftButton.click();
  await expect.poll(async () => (await bounds(left)).width).toBe(leftStart + 56);
  await drag(page, rightGrip, 329);
  await expect(right).toBeHidden();
  await rightGrip.dblclick();
  await expect.poll(async () => (await bounds(right)).width).toBe(rightStart + 64);
  await rightButton.click();
  await leftGrip.dblclick();
  await expect(right).toBeHidden();
  await expect(left).toBeHidden();
  expect((await bounds(chat)).width).toBe(1440);

  await page.reload();
  await expect(leftButton).toHaveAttribute('aria-expanded', 'false');
  await expect(rightButton).toHaveAttribute('aria-expanded', 'false');
  expect((await bounds(chat)).width).toBe(1440);
  await leftButton.click();
  await expect.poll(async () => (await bounds(left)).width).toBe(leftStart + 56);
  await left.getByRole('button', { name: '+ New session' }).click();
  await expect(left).toBeVisible();
  await expect(right).toBeHidden();
  expect((await bounds(left)).width).toBe(leftStart + 56);
});

test('keyboard resize and narrow drawers preserve desktop widths', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 860 });
  const left = page.getByLabel('Sessions', { exact: true });
  const right = page.getByLabel('Live activity', { exact: true });
  const leftGrip = page.getByRole('separator', { name: 'Resize Sessions' });
  const rightGrip = page.getByRole('separator', { name: 'Resize Live Activity' });
  const leftWidth = (await bounds(left)).width;
  const rightWidth = (await bounds(right)).width;
  await leftGrip.press('ArrowRight');
  await rightGrip.press('Shift+ArrowLeft');
  await expect.poll(async () => (await bounds(left)).width).toBe(leftWidth + 16);
  await expect.poll(async () => (await bounds(right)).width).toBe(rightWidth + 40);
  await rightGrip.press('Home');
  await expect(right).toBeHidden();
  await rightGrip.press('Enter');
  await expect.poll(async () => (await bounds(right)).width).toBe(rightWidth + 40);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(leftGrip).toBeHidden();
  await expect(rightGrip).toBeHidden();
  await expect(left).toBeHidden();
  await expect(right).toBeHidden();
  await page.getByRole('button', { name: 'Sessions', exact: true }).click();
  await expect(left).toBeInViewport();
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await expect(left).toBeHidden();
  await expect(right).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(right).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(page.getByLabel('Message', { exact: true })).toBeInViewport();
  await page.setViewportSize({ width: 1400, height: 860 });
  await expect(left).toBeVisible();
  await expect(right).toBeVisible();
  await expect.poll(async () => (await bounds(left)).width).toBe(leftWidth + 16);
  await expect.poll(async () => (await bounds(right)).width).toBe(rightWidth + 40);
});

test('touch moves a docked divider without producing a text selection', async ({ page, context }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const divider = page.getByRole('separator', { name: 'Resize Sessions' });
  const left = page.getByLabel('Sessions', { exact: true });
  const start = (await bounds(left)).width;
  const box = await bounds(divider);
  const x = Math.round(box.x + box.width / 2);
  const y = Math.round(box.y + 100);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + 70, y }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect.poll(async () => (await bounds(left)).width).toBe(start + 70);
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('');
});

test('layout changes preserve the in-flight session and pending approval', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const action = page.getByRole('button', { name: 'Activity', exact: true });
  const leftGrip = page.getByRole('separator', { name: 'Resize Sessions' });
  const composer = page.getByLabel('Message', { exact: true });
  await composer.fill('slow request');
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  await expect(page.getByRole('button', { name: 'STOP', exact: true })).toBeVisible();
  const initial = Number(await leftGrip.getAttribute('aria-valuenow'));
  await drag(page, leftGrip, 45);
  await expect(leftGrip).toHaveAttribute('aria-valuenow', String(initial + 45));
  await action.click();
  await expect(page.getByRole('button', { name: 'STOP', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'STOP', exact: true }).click();
  await expect(page.locator('.chat .pane-title')).toContainText('Cancelled');
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(page.locator('.session-row').first()).toHaveClass(/active/);
  await expect(page.getByRole('heading', { name: 'READY // WAITING FOR INPUT' })).toBeVisible();

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Execution mode').selectOption('manual');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await composer.fill('Run host preflight');
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  await expect(page.locator('.chat .pane-title')).toContainText('Awaiting approval');
  await expect(page.getByLabel('Live activity', { exact: true })).toBeHidden();
  await page.locator('button[aria-controls="workspace-activity"]').click();
  const approval = page.getByRole('button', { name: 'Approve once' });
  await expect(approval).toBeVisible();
  await drag(page, leftGrip, -25);
  await approval.click();
  await expect(page.locator('.chat .pane-title')).toContainText('Completed');
  await expect(page.getByText(/1\/20 tool calls\/run/)).toBeVisible();
  await expect(page.getByText('SUCCESS · host.preflight')).toBeVisible();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByLabel('Execution mode').selectOption('auto_safe');
  await page.getByRole('button', { name: 'Save settings' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('authenticated layout loads into a new browser profile', async ({ page, browser }) => {
  const endpoint = '**/api/workspace-layout';
  let stored: unknown = null;
  await page.route(endpoint, async route => {
    expect(route.request().headers().authorization).toMatch(/^Bearer /);
    if (route.request().method() === 'PUT') stored = route.request().postDataJSON();
    await route.fulfill({ json: stored });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  const divider = page.getByRole('separator', { name: 'Resize Sessions' });
  const original = Number(await divider.getAttribute('aria-valuenow'));
  await drag(page, divider, 90);
  const saved = page.waitForResponse(response => response.url().endsWith('/workspace-layout')
    && response.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Activity', exact: true }).click();
  await saved;
  await expect.poll(() => stored).toEqual({
    sessions: { width: original + 90, collapsed: false },
    activity: { width: 340, collapsed: true },
  });
  const credentials = await page.evaluate(() => sessionStorage.getItem('blackbox_token'));
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  try {
    await context.route(endpoint, async route => {
      expect(route.request().headers().authorization).toMatch(/^Bearer /);
      await route.fulfill({ json: stored });
    });
    const fresh = await context.newPage();
    await fresh.addInitScript(bearer => {
      if (bearer) sessionStorage.setItem('blackbox_token', bearer);
    }, credentials);
    await fresh.goto(page.url());
    await expect(fresh.getByRole('separator', { name: 'Resize Sessions' }))
      .toHaveAttribute('aria-valuenow', String(original + 90));
    await expect(fresh.getByLabel('Live activity', { exact: true })).toBeHidden();
  } finally {
    await context.close();
  }
});
