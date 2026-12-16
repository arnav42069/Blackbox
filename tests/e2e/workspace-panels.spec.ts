import type { Locator, Page } from '@playwright/test';
import { test, expect, rePairFixture } from './helpers';

async function expireActiveSession(page: Page) {
  // Let startup finish its detail read before arming the one-shot 401.
  const row = page.locator('.session-row.active');
  await expect(row).toBeVisible();
  await page.route('**/api/sessions/*', route => route.fulfill({status: 401, json: {}}), {times: 1});
  await row.click();
}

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

test('edge chevrons and hysteresis with real pointer drags', async ({ page }, info) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const left = page.getByLabel('Sessions', { exact: true });
  const right = page.getByLabel('Live activity', { exact: true });
  const chat = page.getByLabel('Chat', { exact: true });
  const leftGrip = page.getByRole('separator', { name: 'Resize Sessions' });
  const rightGrip = page.getByRole('separator', { name: 'Resize Live Activity' });
  const openLeft = page.getByRole('button', { name: 'Open Sessions', exact: true });
  const openRight = page.getByRole('button', { name: 'Open Live Activity', exact: true });
  const transcript = page.locator('.transcript');
  await transcript.evaluate(element => {
    const spacer = document.createElement('div');
    spacer.style.height = '1800px';
    element.append(spacer);
    element.scrollTop = 220;
  });
  await page.getByLabel('Message', { exact: true }).fill('Draft stays in this session');
  await page.screenshot({ path: info.outputPath('both-expanded.png') });
  for (const grip of [leftGrip, rightGrip]) {
    await grip.hover();
    await expect(grip).toHaveCSS('cursor', 'col-resize');
  }
  const box = await bounds(leftGrip);
  const x = box.x + box.width / 2, y = box.y + 100;
  const start = (await bounds(left)).width;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - start + 120, y);
  await expect.poll(async () => (await bounds(left)).width).toBe(120);
  await page.mouse.move(x - start + 63, y);
  await expect(left).toBeHidden();
  await page.mouse.move(x - start + 75, y);
  await expect(left).toBeHidden();
  await page.mouse.move(x - start + 84, y);
  await expect.poll(async () => (await bounds(left)).width).toBe(84);
  await page.mouse.move(x - start + 60, y);
  await page.mouse.up();
  await page.mouse.move(500, 100);
  await expect(openLeft).toHaveCSS('opacity', '0');
  await expect(right).toBeVisible();
  await page.screenshot({ path: info.outputPath('sessions-collapsed.png') });
  await page.mouse.move(1, 350);
  await expect(openLeft).toHaveCSS('opacity', '1');
  await expect(openLeft).toHaveText('›');
  await page.screenshot({ path: info.outputPath('sessions-hover.png') });
  await page.mouse.move(500, 350);
  await expect(openLeft).toHaveCSS('opacity', '0');
  await openLeft.focus();
  await expect(openLeft).toHaveCSS('opacity', '1');
  await openLeft.press('Enter');
  await expect.poll(async () => (await bounds(left)).width).toBe(start);
  expect(await transcript.evaluate(element => element.scrollTop)).toBe(220);

  // Override the threshold to exercise the configurable setting in CSS.
  await page.locator('.panes').evaluate(el => el.style.setProperty('--panel-collapse-threshold', '80px'));
  const rightWidth = (await bounds(right)).width;
  await drag(page, rightGrip, rightWidth - 75);
  await expect(right).toBeHidden();
  await page.mouse.move(500, 350);
  await page.screenshot({ path: info.outputPath('activity-collapsed.png') });
  await page.mouse.move(1439, 350);
  await expect(openRight).toHaveCSS('opacity', '1');
  await expect(openRight).toHaveText('‹');
  await page.screenshot({ path: info.outputPath('activity-hover.png') });
  await openRight.click();
  await expect.poll(async () => (await bounds(right)).width).toBe(rightWidth);
  await drag(page, rightGrip, rightWidth - 30);
  await drag(page, leftGrip, 30 - start);
  await expect(left).toBeHidden();
  await expect(right).toBeHidden();
  await expect(page.getByLabel('Message', { exact: true })).toHaveValue('Draft stays in this session');
  expect((await bounds(chat)).width).toBe(1440);
  await page.screenshot({ path: info.outputPath('both-collapsed.png') });
  await page.reload();
  await expect(page.getByRole('button', { name:'Sessions', exact:true })).toHaveAttribute('aria-expanded','false');
  await expect(page.getByRole('button', { name:'Activity', exact:true })).toHaveAttribute('aria-expanded','false');
});

test.describe('touch edge controls', () => {
  test.use({ hasTouch: true });
  test('opens both responsive drawers without hover', async ({ page }, info) => {
    await page.setViewportSize({ width: 390, height: 790 });
    const left = page.getByLabel('Sessions', { exact: true });
    const right = page.getByLabel('Live activity', { exact: true });
    await page.screenshot({ path: info.outputPath('touch-edges.png') });
    await page.getByRole('button', { name: 'Open Sessions', exact: true }).tap();
    await expect(left).toBeInViewport();
    await left.getByRole('button', { name: 'Close', exact: true }).tap();
    await page.getByRole('button', { name: 'Open Live Activity', exact: true }).tap();
    await expect(right).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  });
});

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
  await drag(page, rightGrip, 350);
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
  await page.getByRole('button', { name: 'Open Sessions', exact: true }).click();
  await expect(left).toBeInViewport();
  await left.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByRole('button', { name: 'Open Live Activity', exact: true }).click();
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

  await composer.fill('Execute local diagnostics for memory.');
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  await expect(page.locator('.chat .pane-title')).toContainText('Awaiting approval');
  await expect(page.getByLabel('Live activity', { exact: true })).toBeHidden();
  await page.locator('.topbar button[aria-controls="workspace-activity"]').click();
  const approval = page.getByRole('button', { name: 'Approve once' });
  await expect(approval).toBeVisible();
  await drag(page, leftGrip, -25);
  await approval.click();
  await expect(page.locator('.chat .pane-title')).toContainText('Completed');
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await expect(page.getByText(/1\/20 tool calls\/run/)).toBeVisible();
  await expect(page.getByText('SUCCESS · host.diagnostics')).toBeVisible();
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

for (const [width, triggerName, region] of [
  [390, 'Open Sessions', 'Sessions'],
  [390, 'Open Live Activity', 'Live activity'],
  [844, 'Activity', 'Live activity'],
] as const) {
  test(`drawer keyboard focus for ${region} at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 390 });
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('pending draft');
    const trigger = page.getByRole('button', { name: triggerName, exact: true });
    const drawer = page.getByRole('complementary', { name: region, exact: true });
    const close = drawer.getByRole('button', { name: 'Close', exact: true });
    for (const key of ['Escape', 'Enter']) {
      await trigger.press('Enter');
      await expect(drawer).toBeVisible();
      await expect(close).toBeFocused();
      await page.keyboard.press(key);
      await expect(drawer).toBeHidden();
      await expect(trigger).toBeFocused();
      await expect(input).toHaveValue('pending draft');
    }
  });
}

for (const key of ['Enter', 'Escape']) {
  test('pending review restores keyboard focus without granting approval via ' + key, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByLabel('Message', { exact: true }).fill('Execute local diagnostics for memory.');
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    const close = page.getByLabel('Live activity', { exact: true }).getByRole('button', { name: 'Close' });
    const approve = page.getByRole('button', { name: 'Approve once' });
    await expect(approve).toBeVisible();
    await expect(close).not.toBeFocused();
    await close.press(key);
    const review = page.getByRole('button', { name: 'Awaiting approval' });
    await expect(review).toBeFocused();
    await review.press('Enter');
    await expect(close).toBeFocused();
    await expect(approve).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(review).toBeVisible();
    await expect(review).toBeFocused();
    await page.setViewportSize({width: 1440, height: 900});
    await expect(page.locator('#review-approval')).toHaveCount(0);
    await expect(approve).toBeVisible();
    await expect(page.locator('.panel-toggle[aria-controls="workspace-activity"]')).toBeFocused({timeout: 1500});
    await expect(approve).not.toBeFocused();
  });
}

test('narrowing a docked Sessions panel recovers the focused row at its opener', async ({page}) => {
  const input = page.getByLabel('Message', {exact: true});
  await input.fill('resize draft');
  const row = page.locator('.session-row.active');
  await row.focus();
  await expect(row).toBeFocused();
  await page.setViewportSize({width: 390, height: 844});
  await expect(row).toBeHidden();
  await expect(page.getByRole('button', {name: 'Open Sessions', exact: true})).toBeFocused({timeout: 1500});
  await expect(input).toHaveValue('resize draft');
});

test('narrowing a docked workspace keeps composer focus', async ({page}) => {
  const input = page.getByLabel('Message', {exact: true});
  await page.locator('.session-row.active').focus();
  await input.fill('keep editing');
  await page.setViewportSize({width: 390, height: 844});
  await expect(page.locator('.session-row.active')).toBeHidden();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('keep editing');
});

for (const width of [390, 844]) {
  test('narrowing a docked activity panel leaves approval pending at ' + width, async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.getByLabel('Message', {exact: true}).fill('Execute local diagnostics for memory.');
    await page.getByRole('button', {name: 'RUN', exact: true}).click();
    const approve = page.getByRole('button', {name: 'Approve once'});
    await expect(approve).toBeVisible();
    await approve.focus();
    await page.setViewportSize({width, height: 844});
    const opener = page.locator(width === 390 ? '#open-activity-edge' : '.panel-toggle[aria-controls="workspace-activity"]');
    await expect(opener).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(approve).toBeVisible();
    await expect(page.locator('.activity .drawer-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await expect(page.locator('.chat .pane-title')).toContainText('Awaiting approval');
  });
}

for (const side of ['sessions', 'activity']) {
  test('widening restores the removed edge opener to the toolbar for ' + side, async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    const edge = page.locator('#open-' + side + '-edge');
    await edge.focus();
    await expect(edge).toBeFocused();
    await page.setViewportSize({width: 430, height: 844});
    await expect(edge).toBeFocused();
    await page.setViewportSize({width: 1440, height: 900});
    await expect(edge).toHaveCount(0);
    const toggle = page.locator('.panel-toggle[aria-controls="workspace-' + side + '"]');
    await expect(toggle).toBeFocused();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  });
}

for (const side of ['sessions', 'activity']) {
  test('phone and tablet transfer focus to a visible control for ' + side, async ({page}) => {
    await page.setViewportSize({width: 844, height: 390});
    const toggle = page.locator('.panel-toggle[aria-controls="workspace-' + side + '"]');
    const edge = page.locator('#open-' + side + '-edge');
    await toggle.focus();
    await page.setViewportSize({width: 390, height: 844});
    await expect(edge).toBeFocused();
    await page.setViewportSize({width: 844, height: 390});
    await expect(toggle).toBeFocused();
  });
}

for (const side of ['sessions', 'activity']) {
  test('hidden resize handle returns focus without changing width for ' + side, async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    const grip = page.locator('.panel-divider-' + side + ' .panel-grip');
    const width = await grip.getAttribute('aria-valuenow');
    await grip.focus();
    await expect(grip).toBeFocused();
    await page.setViewportSize({width: side === 'sessions' ? 390 : 844, height: 844});
    await expect(grip).toBeHidden();
    const opener = page.locator(side === 'sessions' ? '#open-sessions-edge' : '.panel-toggle[aria-controls="workspace-activity"]');
    await expect(opener).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#workspace-' + side + ' .drawer-close')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
    await page.setViewportSize({width: 1440, height: 900});
    await expect(grip).toBeVisible();
    await expect(grip).toHaveAttribute('aria-valuenow', width!);
  });
}

test('docking keeps visible session focus and replaces a hidden Close target', async ({page}) => {
  const row = page.locator('.session-row.active');
  const toggle = page.locator('.panel-toggle[aria-controls="workspace-sessions"]');
  const close = page.locator('.sessions .drawer-close');
  for (const target of [close, row]) {
    await page.setViewportSize({width: 390, height: 844});
    await page.locator('#open-sessions-edge').press('Enter');
    await expect(close).toBeFocused();
    await target.focus();
    await page.setViewportSize({width: 1440, height: 900});
    await expect(close).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(target === close ? toggle : row).toBeFocused();
  }
});

test('pairing expiry discards queued layout saves and frees the new pairing', async ({page}) => {
  const widths: number[] = [];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    widths.push(route.request().postDataJSON().sessions.width);
    if (widths.length === 1) await held;
    await route.fulfill({json: route.request().postDataJSON()});
  });
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  try {
    await grip.press('ArrowRight');
    await expect.poll(() => widths).toEqual([240]);
    await grip.press('ArrowRight');
    await expect(grip).toHaveAttribute('aria-valuenow', '256');
    await expireActiveSession(page);
    await rePairFixture(page);
    await expect(grip).toHaveAttribute('aria-valuenow', '224');
    await grip.press('ArrowLeft');
    await expect.poll(() => widths).toEqual([240, 208]);
  } finally {
    release();
  }
  await grip.press('ArrowLeft');
  await expect.poll(() => widths).toEqual([240, 208, 192]);
});

for (const status of [200, 503]) {
  test('rapid layout changes send only the latest snapshot after ' + status, async ({page}) => {
    const writes: number[][] = [];
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/workspace-layout', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const {sessions, activity} = route.request().postDataJSON();
      writes.push([sessions.width, activity.width]);
      if (writes.length === 1) {
        await held;
        return route.fulfill({status, json: {sessions, activity}});
      }
      await route.fulfill({json: {sessions, activity}});
    });
    const left = page.getByRole('separator', {name: 'Resize Sessions'});
    const right = page.getByRole('separator', {name: 'Resize Live Activity'});
    try {
      await left.press('ArrowRight');
      await expect.poll(() => writes).toEqual([[240, 340]]);
      await left.press('ArrowRight');
      await right.press('ArrowLeft');
      await left.press('ArrowRight');
      expect(writes).toHaveLength(1);
    } finally {
      release();
    }
    await expect.poll(() => writes).toEqual([[240, 340], [272, 356]]);
    await right.press('ArrowRight');
    await expect.poll(() => writes).toEqual([[240, 340], [272, 356], [272, 340]]);
    await expect(page.getByRole("status").filter({hasText: /layout/i})).toHaveCount(0);
  });
}

test('layout input during pairing teardown cannot persist a stale resize', async ({page}) => {
  const writes: number[] = [];
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() === 'PUT') writes.push(route.request().postDataJSON().sessions.width);
    await route.continue();
  });
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  await grip.evaluate(handle => {
    window.addEventListener('blackbox-pairing-expired', () => {
      const key = 'blackbox.workspace-layout.v1';
      const before = localStorage.getItem(key);
      handle.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true}));
      document.body.dataset.layoutUnchanged = String(localStorage.getItem(key) === before);
    }, {once: true});
  });
  await expireActiveSession(page);
  await expect(page.locator('body')).toHaveAttribute('data-layout-unchanged', 'true');
  await rePairFixture(page);
  await grip.press('ArrowLeft');
  await expect.poll(() => writes).toEqual([208]);
});

test('layout migration limits nested fields in both directions', async ({page}) => {
  const key = 'blackbox.workspace-layout.v1';
  const layout = {
    sessions: {width: 270, collapsed: false},
    activity: {width: 400, collapsed: true},
  };
  const extended = {
    sessions: {...layout.sessions, unrelated: 'fixture'},
    activity: {...layout.activity, extra: {ignored: true}},
  };
  const writes: unknown[] = [];
  let remote: typeof extended | null = null;
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() === 'PUT') {
      writes.push(route.request().postDataJSON());
      return route.fulfill({json: layout});
    }
    return route.fulfill({body: JSON.stringify(remote), contentType: 'application/json'});
  });
  await page.evaluate(({key, extended}) => localStorage.setItem(key, JSON.stringify(extended)), {key, extended});
  await page.reload();
  await expect.poll(() => writes).toEqual([layout]);

  remote = extended;
  await page.evaluate(key => localStorage.removeItem(key), key);
  await page.reload();
  const stored = () => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null'), key);
  await expect.poll(stored).toEqual(layout);

  remote = {...extended, sessions: {...extended.sessions, width: 0}};
  await page.reload();
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  await expect(grip).toHaveAttribute('aria-valuenow', '270');
  await grip.press('ArrowRight');
  await expect.poll(() => writes).toEqual([layout, {...layout, sessions: {...layout.sessions, width: 286}}]);
});

test('layout save warning preserves focus and clears on successful resize', async ({page}) => {
  let writes = 0;
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    return route.fulfill(++writes === 1
      ? {status: 500, json: {detail: 'private-fixture'}}
      : {json: route.request().postDataJSON()});
  });
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  await grip.press('ArrowRight');
  await expect.poll(() => writes).toBe(1);
  const warning = page.getByRole('status').filter({hasText: /layout/i});
  await expect(warning).toContainText(/browser/i, {timeout: 2000});
  await expect(page.getByText('private-fixture')).toHaveCount(0);
  await expect(grip).toBeFocused();
  await grip.press('ArrowRight');
  await expect.poll(() => writes).toBe(2);
  await expect(warning).toHaveCount(0);
});

test('layout save warning distinguishes blocked storage and clears after pairing expiry', async ({page}) => {
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (key === 'blackbox.workspace-layout.v1') throw new Error('Storage unavailable');
      save.call(this, key, value);
    };
  });
  await page.route('**/api/workspace-layout', route => route.request().method() === 'PUT'
    ? route.fulfill({status: 500, json: {}})
    : route.continue());
  await page.getByRole('separator', {name: 'Resize Sessions'}).press('ArrowRight');
  const warning = page.getByRole('status').filter({hasText: /layout/i});
  await expect(warning).toContainText('Changes may be lost');
  await expect(warning).not.toContainText('saved in this browser');
  await expireActiveSession(page);
  await rePairFixture(page);
  await expect(warning).toHaveCount(0);
});

for (const status of [200, 500]) {
  test('unavailable layout read keeps browser preferences after HTTP ' + status, async ({page}) => {
    await page.evaluate(() => localStorage.setItem('blackbox.workspace-layout.v1', JSON.stringify({
      sessions: {width: 264, collapsed: false}, activity: {width: 340, collapsed: false},
    })));
    let writes = 0;
    await page.route('**/api/workspace-layout', route => {
      if (route.request().method() === 'GET') return route.fulfill({status, json: {detail: 'private-fixture'}});
      writes++;
      return route.fulfill({json: route.request().postDataJSON()});
    });
    await page.reload();
    const warning = page.getByRole('status').filter({hasText: 'Could not load the saved layout'});
    await expect(warning).toBeVisible();
    await expect(page.getByText('private-fixture')).toHaveCount(0);
    const grip = page.getByRole('separator', {name: 'Resize Sessions'});
    await expect(grip).toHaveAttribute('aria-valuenow', '264');
    expect(writes).toBe(0);
    await grip.press('ArrowRight');
    await expect(warning).toHaveCount(0);
    expect(writes).toBe(1);
  });
}

test('late failed layout read cannot replace a newer saved resize', async ({page}) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reads = 0;
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() === 'PUT') return route.fulfill({json: route.request().postDataJSON()});
    reads++;
    await held;
    await route.fulfill({status: 500, json: {}});
  });
  const failed = page.waitForResponse(r => r.url().endsWith('/workspace-layout') && r.status() === 500);
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  try {
    await page.reload();
    await expect.poll(() => reads).toBe(1);
    const saved = page.waitForResponse(r => r.url().endsWith('/workspace-layout') && r.request().method() === 'PUT');
    await grip.press('ArrowRight');
    await (await saved).finished();
  } finally {
    release();
  }
  await (await failed).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect(grip).toHaveAttribute('aria-valuenow', '240');
  await expect(page.getByRole('status').filter({hasText: /layout/i})).toHaveCount(0);
});

test('stalled layout read times out without cancelling the next save', async ({page}) => {
  await page.clock.install();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let reads = 0, writes = 0;
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() === 'PUT') {
      writes++;
      return route.fulfill({json: route.request().postDataJSON()});
    }
    reads++;
    await held;
    await route.fulfill({json: {
      sessions: {width: 450, collapsed: false}, activity: {width: 400, collapsed: false},
    }});
  });
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  try {
    await page.reload();
    await expect(page.locator('.session-row.active')).toBeVisible();
    await expect.poll(() => reads).toBe(1);
    const cancelled = page.waitForEvent('requestfailed', r => r.url().endsWith('/workspace-layout'));
    await page.clock.fastForward(16000);
    await cancelled;
    const warning = page.getByRole('status').filter({hasText: 'Could not load the saved layout'});
    await expect(warning).toBeVisible();
    expect(writes).toBe(0);
    await grip.press('ArrowRight');
    await expect(warning).toHaveCount(0);
    expect(writes).toBe(1);
  } finally {
    release();
  }
  await expect(grip).toHaveAttribute('aria-valuenow', '240');
});

for (const expire of [false, true]) {
  test('delayed layout save clears after ' + (expire ? 'pairing expiry' : 'ordered completion'), async ({page}) => {
    await page.clock.install();
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const writes: number[] = [];
    await page.route('**/api/workspace-layout', async route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const snapshot = route.request().postDataJSON();
      writes.push(snapshot.sessions.width);
      if (writes.length === 1) await held;
      await route.fulfill({json: snapshot});
    });
    const grip = page.getByRole('separator', {name: 'Resize Sessions'});
    const status = page.getByRole('status').filter({hasText: 'Layout save is taking longer'});
    try {
      await grip.press('ArrowRight');
      await expect.poll(() => writes).toEqual([240]);
      await grip.press('ArrowRight');
      await page.clock.fastForward(16000);
      await expect(status).toBeVisible();
      await expect(grip).toBeFocused();
      expect(writes).toEqual([240]);
      if (expire) {
        await expireActiveSession(page);
        await rePairFixture(page);
      }
    } finally {
      release();
    }
    await expect(status).toHaveCount(0);
    expect(writes).toEqual(expire ? [240] : [240, 256]);
  });
}

for (const fault of ['missing', 'width', 'collapsed']) {
  test('unconfirmed layout response preserves local choices for ' + fault, async ({page}) => {
    let writes = 0;
    await page.route('**/api/workspace-layout', route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const {sessions, activity} = route.request().postDataJSON();
      if (++writes === 1) {
        if (fault === 'missing') return route.fulfill({json: {}});
        if (fault === 'width') sessions.width = 224;
        if (fault === 'collapsed') activity.collapsed = true;
      }
      return route.fulfill({json: {activity, sessions}});
    });
    const grip = page.getByRole('separator', {name: 'Resize Sessions'});
    await grip.press('ArrowRight');
    const warning = page.getByRole('status').filter({hasText: 'Server save unconfirmed'});
    await expect(warning).toBeVisible();
    await expect(grip).toHaveAttribute('aria-valuenow', '240');
    await expect(page.locator('#workspace-activity')).toBeVisible();
    expect(writes).toBe(1);
    await grip.press('ArrowRight');
    await expect(warning).toHaveCount(0);
    expect(writes).toBe(2);
  });
}

test('retry layout save preserves the snapshot and blocks duplicate activation', async ({page}) => {
  const writes: unknown[] = [];
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    const snapshot = route.request().postDataJSON();
    writes.push(snapshot);
    if (writes.length === 1) return route.fulfill({status: 500, json: {}});
    await held;
    await route.fulfill({json: snapshot});
  });
  const input = page.getByLabel('Message', {exact: true});
  await input.fill('keep draft');
  await page.getByRole('separator', {name: 'Resize Sessions'}).press('ArrowRight');
  const retry = page.getByRole('button', {name: 'Retry layout save'});
  try {
    await expect(retry).toBeVisible();
    expect(writes).toHaveLength(1);
    await retry.press('Enter');
    await expect(retry).toHaveAttribute('aria-disabled', 'true');
    await retry.press('Enter');
    await expect.poll(() => writes.length).toBe(2);
  } finally {
    release();
  }
  await expect(retry).toHaveCount(0);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('keep draft');
  expect(writes).toEqual([writes[0], writes[0]]);
});

test('a new resize retires an old warning and a retry respects moved focus', async ({page}) => {
  await page.clock.install();
  const gates: Array<() => void> = [];
  const held = [0, 1].map(() => new Promise<void>(resolve => gates.push(resolve)));
  let writes = 0;
  await page.route('**/api/workspace-layout', async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    const index = ++writes;
    if (index > 1) await held[index - 2];
    return route.fulfill(index < 3 ? {status: 500, json: {}} : {json: route.request().postDataJSON()});
  });
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  const retry = page.getByRole('button', {name: 'Retry layout save'});
  const other = page.getByRole('separator', {name: 'Resize Live Activity'});
  try {
    await grip.press('ArrowRight');
    await expect(retry).toBeVisible();
    await grip.press('ArrowRight');
    await expect.poll(() => writes).toBe(2);
    await expect(retry).toHaveCount(0);
    await expect(page.getByText(/Server save unconfirmed/)).toHaveCount(0);
    await page.clock.fastForward(16000);
    await expect(page.getByText(/Layout save is taking longer/)).toBeVisible();
    gates[0]();
    await retry.press('Enter');
    await expect.poll(() => writes).toBe(3);
    await other.focus();
  } finally {
    gates.forEach(release => release());
  }
  await expect(retry).toHaveCount(0);
  await expect(other).toBeFocused();
  expect(writes).toBe(3);
});

test('retry layout read restores saved widths without losing a draft or writing', async ({page}) => {
  let reads = 0, writes = 0;
  await page.route('**/api/workspace-layout', route => {
    if (route.request().method() === 'PUT') writes++;
    else if (++reads === 1) return route.fulfill({status: 500, json: {}});
    return route.fulfill({json: {
      sessions: {width: 288, collapsed: false}, activity: {width: 340, collapsed: false},
    }});
  });
  await page.reload();
  await expect(page.locator('.session-row.active')).toBeVisible();
  const input = page.getByLabel('Message', {exact: true});
  await input.fill('preserve during layout recovery');
  const retry = page.getByRole('button', {name: 'Retry layout read'});
  await expect(retry).toBeVisible({timeout: 2000});
  await retry.press('Enter');
  await expect(page.getByRole('separator', {name: 'Resize Sessions'})).toHaveAttribute('aria-valuenow', '288');
  await expect(retry).toHaveCount(0);
  await expect(input).toHaveValue('preserve during layout recovery');
  expect([reads, writes]).toEqual([2, 0]);
});

for (const scenario of ['empty', 'resize', 'expiry']) {
  test('held layout retry protects the workspace on ' + scenario, async ({page}) => {
    let reads = 0, writes = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/workspace-layout', async route => {
      if (route.request().method() === 'PUT') {
        writes++;
        return route.fulfill({json: route.request().postDataJSON()});
      }
      if (++reads === 1) return route.fulfill({status: 500, json: {}});
      if (reads > 2) return route.continue();
      await held;
      if (scenario === 'empty') return route.fulfill({body: 'null', contentType: 'application/json'});
      return route.fulfill({json: {
        sessions: {width: 333, collapsed: false}, activity: {width: 400, collapsed: false},
      }});
    });
    await page.reload();
    const retry = page.getByRole('button', {name: 'Retry layout read'});
    const grip = page.getByRole('separator', {name: 'Resize Sessions'});
    await expect(retry).toBeVisible();
    const completed = page.waitForEvent(scenario === 'expiry' ? 'requestfailed' : 'requestfinished',
      request => request.method() === 'GET' && request.url().endsWith('/workspace-layout'));
    try {
      await retry.press('Enter');
      await expect.poll(() => reads).toBe(2);
      await retry.press('Enter');
      if (scenario === 'resize') await grip.press('ArrowRight');
      if (scenario === 'expiry') {
        await expireActiveSession(page);
        await rePairFixture(page);
      }
    } finally {
      release();
    }
    await completed;
    await expect(retry).toHaveCount(0);
    await expect(grip).toHaveAttribute('aria-valuenow', scenario === 'resize' ? '240' : '224');
    expect(writes).toBe(scenario === 'resize' ? 1 : 0);
    expect(reads).toBe(scenario === 'expiry' ? 3 : 2);
  });
}

for (const destination of ['row', 'composer']) {
  test('restored collapse respects focus moved to ' + destination, async ({page}) => {
    let reads = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/workspace-layout', async route => {
      if (++reads === 1) return route.fulfill({status: 500, json: {}});
      await held;
      await route.fulfill({json: {
        sessions: {width: 270, collapsed: true}, activity: {width: 340, collapsed: false},
      }});
    });
    await page.reload();
    const row = page.locator('.session-row.active');
    const input = page.getByLabel('Message', {exact: true});
    try {
      await page.getByRole('button', {name: 'Retry layout read'}).press('Enter');
      await expect.poll(() => reads).toBe(2);
      await row.focus();
      if (destination === 'composer') await input.fill('still editing');
    } finally {
      release();
    }
    await expect(row).toBeHidden();
    if (destination === 'composer') {
      await expect(input).toBeFocused();
      await expect(input).toHaveValue('still editing');
    } else {
      await expect(page.locator('.panel-toggle[aria-controls="workspace-sessions"]')).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(row).toBeVisible();
    }
  });
}

for (const side of ['sessions', 'activity']) {
  test('viewport change cancels an active drag for ' + side, async ({page}) => {
    let writes = 0;
    await page.route('**/api/workspace-layout', route => {
      if (route.request().method() !== 'PUT') return route.continue();
      writes++;
      return route.fulfill({json: route.request().postDataJSON()});
    });
    await page.setViewportSize({width: 1440, height: 900});
    const grip = page.locator('.panel-divider-' + side + ' .panel-grip');
    const original = Number(await grip.getAttribute('aria-valuenow'));
    const delta = side === 'sessions' ? 40 : -40;
    const box = await bounds(grip);
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 100);
    await page.mouse.down();
    try {
      await page.mouse.move(x + delta, box.y + 100);
      await expect(page.locator('.panes')).toHaveAttribute('data-resizing', 'true');
      await page.setViewportSize({width: 390, height: 844});
      await expect(page.locator('.panes')).not.toHaveAttribute('data-resizing', 'true');
    } finally {
      await page.mouse.up();
    }
    await page.setViewportSize({width: 1440, height: 900});
    await expect(grip).toHaveAttribute('aria-valuenow', String(original));
    expect(writes).toBe(0);
    await drag(page, grip, delta);
    await expect(grip).toHaveAttribute('aria-valuenow', String(original + 40));
    await expect.poll(() => writes).toBe(1);
  });
}

for (const source of ['keyboard', 'read']) {
  test('new panel geometry supersedes pointer preview after ' + source, async ({page}) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let reads = 0;
    const writes: number[] = [];
    await page.route('**/api/workspace-layout', async route => {
      if (route.request().method() === 'PUT') {
        const value = route.request().postDataJSON();
        writes.push(value.sessions.width);
        return route.fulfill({json: value});
      }
      if (++reads === 1) return route.fulfill({status: 500, json: {}});
      await held;
      await route.fulfill({json: {
        sessions: {width: 224, collapsed: false}, activity: {width: 410, collapsed: false},
      }});
    });
    if (source === 'read') {
      await page.reload();
      await page.getByRole('button', {name: 'Retry layout read'}).click();
      await expect.poll(() => reads).toBe(2);
    }
    const grip = page.getByRole('separator', {name: 'Resize Sessions'});
    const box = await bounds(grip);
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 100);
    await page.mouse.down();
    try {
      await page.mouse.move(x + 50, box.y + 100);
      await expect(page.locator('.panes')).toHaveAttribute('data-resizing', 'true');
      if (source === 'keyboard') await grip.press('ArrowRight');
      else release();
      await expect(page.locator('.panes')).not.toHaveAttribute('data-resizing', 'true');
    } finally {
      release();
      await page.mouse.up();
    }
    await expect(grip).toHaveAttribute('aria-valuenow', source === 'keyboard' ? '240' : '224');
    await expect(page.getByRole('separator', {name: 'Resize Live Activity'}))
      .toHaveAttribute('aria-valuenow', source === 'keyboard' ? '340' : '410');
    await expect.poll(() => writes).toEqual(source === 'keyboard' ? [240] : []);
  });
}

for (const [side, interruption] of [
  ['sessions', 'Escape'], ['activity', 'Escape'], ['sessions', 'blur'], ['activity', 'hidden'],
]) {
  test(interruption + ' cancels a live divider preview for ' + side, async ({page}) => {
    let writes = 0;
    await page.route('**/api/workspace-layout', route => {
      if (route.request().method() !== 'PUT') return route.continue();
      writes++;
      return route.fulfill({json: route.request().postDataJSON()});
    });
    const grip = page.locator('.panel-divider-' + side + ' .panel-grip');
    const panel = page.locator('#workspace-' + side);
    const original = (await bounds(panel)).width;
    const box = await bounds(grip);
    const x = box.x + box.width / 2;
    await page.mouse.move(x, box.y + 100);
    await page.mouse.down();
    try {
      await page.mouse.move(x + (side === 'sessions' ? 45 : -45), box.y + 100);
      await expect.poll(async () => (await bounds(panel)).width).toBe(original + 45);
      if (interruption === 'Escape') {
        await grip.dispatchEvent('keydown', {key: 'Escape', isComposing: true});
        await expect(page.locator('.panes')).toHaveAttribute('data-resizing', 'true');
        await page.keyboard.press('Escape');
      } else if (interruption === 'blur') await page.evaluate(() => window.dispatchEvent(new Event('blur')));
      else await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', {configurable: true, value: true});
        document.dispatchEvent(new Event('visibilitychange'));
        Reflect.deleteProperty(document, 'hidden');
      });
      await expect.poll(async () => (await bounds(panel)).width).toBe(original);
      await expect(page.locator('.panes')).not.toHaveAttribute('data-resizing', 'true');
    } finally {
      await page.mouse.up();
    }
    expect(writes).toBe(0);
    await drag(page, grip, side === 'sessions' ? 30 : -30);
    await expect.poll(() => writes).toBe(1);
    await expect.poll(async () => (await bounds(panel)).width).toBe(original + 30);
  });
}

for (const key of ['Enter', 'Space']) {
  test('held divider toggle changes state once for ' + key, async ({page}) => {
    const changes: boolean[] = [];
    await page.route('**/api/workspace-layout', route => {
      if (route.request().method() !== 'PUT') return route.continue();
      const snapshot = route.request().postDataJSON();
      changes.push(snapshot.sessions.collapsed);
      return route.fulfill({json: snapshot});
    });
    const grip = page.getByRole('separator', {name: 'Resize Sessions'});
    await grip.focus();
    await grip.dispatchEvent('keydown', {key: 'Enter', isComposing: true});
    await expect(grip).toHaveAttribute('aria-valuenow', '224');
    await page.keyboard.down(key);
    await expect.poll(() => changes).toEqual([true]);
    await page.keyboard.down(key);
    await page.keyboard.up(key);
    await expect(grip).toHaveAttribute('aria-valuenow', '0');
    await page.keyboard.press(key);
    await expect.poll(() => changes).toEqual([true, false]);
    await page.keyboard.down('ArrowRight');
    await page.keyboard.down('ArrowRight');
    await page.keyboard.up('ArrowRight');
    await expect(grip).toHaveAttribute('aria-valuenow', '256');
  });
}

test('divider leaves browser shortcuts uncancelled and keeps Shift resizing', async ({page}) => {
  const grip = page.getByRole('separator', {name: 'Resize Sessions'});
  await grip.focus();
  const accepted = await grip.evaluate(element => {
    const keys = [
      {key: 'ArrowLeft', altKey: true},
      {key: 'Home', ctrlKey: true},
      {key: 'ArrowRight', metaKey: true},
      {key: 'Enter', ctrlKey: true},
    ];
    return keys.map(init => element.dispatchEvent(new KeyboardEvent('keydown', {
      ...init, cancelable: true, bubbles: true,
    })));
  });
  expect(accepted).toEqual([true, true, true, true]);
  await expect(grip).toHaveAttribute('aria-valuenow', '224');
  await grip.press('Shift+ArrowRight');
  await expect(grip).toHaveAttribute('aria-valuenow', '264');
});

test('divider keyboard instructions remain available when collapsed', async ({page}) => {
  for (const name of ['Resize Sessions', 'Resize Live Activity']) {
    const grip = page.getByRole('separator', {name, exact: true});
    await expect(grip).toHaveAccessibleDescription(/Left and Right arrows.*Shift.*Enter or Space.*Home.*End/);
    await expect(grip).toHaveAttribute('title', /Escape/);
    await grip.press('Home');
    await expect(grip).toHaveAttribute('aria-valuetext', 'Collapsed');
    await expect(grip).toHaveAccessibleDescription(/Enter or Space/);
    await grip.press('Enter');
    await expect(grip).toHaveAttribute('aria-valuetext', /pixels/);
  }
});
