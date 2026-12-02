import { test, expect } from './helpers';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const actions = [
  'Workspace objective', 'Command diagnostics', 'HTTP evidence review', 'Report browser',
  'Defensive assessment', 'Retry last message', 'Export', 'Delete session',
];
const screenshots = process.env.BLACKBOX_QA_REPORT;
test.describe('touch workspace', () => {
  test.use({ hasTouch: true });
  for (const width of [375, 390, 430, 768, 1440]) {
    test(`terminal, disclosures and compact input at ${width}`, async ({ page, context }) => {
      await page.setViewportSize({ width, height: 844 });
      const meta = page.getByRole('button', {name: 'Terminal / Chat', exact: true});
      const tools = page.getByRole('button', {name: 'Session tools', exact: true});
      const input = page.getByLabel('Message', {exact: true});
      const composer = page.locator('form.composer');
      const menu = page.getByRole('group', {name: 'Session tools'});
      const data = page.getByRole('region', {name: 'Terminal metadata'});
      const transcript = page.locator('.transcript');
      const shot = async (kind: string) => {
        if (!screenshots) return;
        const dir = join(screenshots, 'mobile');
        mkdirSync(dir,{recursive:true});
        await page.screenshot({path: join(dir,`${width}-${kind}.png`)});
      };
      await expect(meta).toHaveAttribute('aria-expanded', 'false');
      await expect(menu).toBeHidden();
      const initial = (await composer.boundingBox())!;
      expect(initial.height).toBeGreaterThanOrEqual(44);
      expect(initial.height).toBeLessThanOrEqual(52);
      const transcriptBox = (await transcript.boundingBox())!;
      expect(transcriptBox.height).toBeGreaterThan(844 * 0.78);
      const clip = (await page.getByRole('button',{name:'Attach images'}).boundingBox())!;
      const run = (await page.getByRole('button',{name:'RUN',exact:true}).boundingBox())!;
      expect(run.x - clip.x - clip.width).toBeGreaterThanOrEqual(0);
      expect(run.x - clip.x - clip.width).toBeLessThan(10);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await shot('terminal');
      await meta.tap();
      for (const label of ['TARGET','NO SCOPE','tool calls/run','Vision','Tools','Structured output']) {
        await expect(data).toContainText(label);
      }
      await shot('metadata');
      await input.tap();
      await expect(data).toBeHidden();
      await meta.press('Enter');
      await expect(data).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(meta).toBeFocused();
      await tools.tap();
      for (const name of actions) await expect(menu.getByRole('button',{name,exact:true})).toBeInViewport();
      await shot('tools');
      await input.tap();
      await expect(menu).toBeHidden();
      await tools.press('Space');
      await page.keyboard.press('Escape');
      await expect(tools).toBeFocused();
      await input.fill('first line');
      await input.press('Shift+Enter');
      await input.pressSequentially('second line');
      await expect(input).toHaveValue('first line\nsecond line');
      await expect.poll(async()=> (await composer.boundingBox())!.height).toBeGreaterThan(initial.height);
      await shot('multiline');
      await input.fill('');
      await expect.poll(async()=> (await composer.boundingBox())!.height).toBe(initial.height);
      if (width < 720) {
        const cdp = await context.newCDPSession(page);
        await cdp.send('Emulation.setSafeAreaInsetsOverride', {insets:{bottom:34}});
        await expect.poll(async()=> (await composer.boundingBox())!.y + initial.height).toBeLessThanOrEqual(810);
        await page.setViewportSize({width, height:460});
        await expect(input).toBeInViewport();
        await expect.poll(async()=> (await composer.boundingBox())!.y + initial.height).toBeLessThanOrEqual(426);
        const edge = page.getByRole('button', {name:'Open Live Activity'});
        const edgeBox = (await edge.boundingBox())!;
        expect(edgeBox.y + edgeBox.height).toBeLessThanOrEqual((await transcript.boundingBox())!.y+1);
        await edge.tap();
        await expect(page.getByLabel('Live activity',{exact:true})).toBeInViewport();
        await page.keyboard.press('Escape');
        await cdp.detach();
      }
    });
  }
});
test('declining deletion preserves the active session', async ({page}) => {
  let deletes = 0;
  page.on('request', req => { if(req.method()==='DELETE') deletes++; });
  const selected=await page.locator('.session-row.active').innerText();
  await page.getByRole('button', {name:'Session tools'}).click();
  const dismissed = page.waitForEvent('dialog').then(async dialog=>{
    expect(dialog.type()).toBe('confirm');
    await dialog.dismiss();
  });
  await page.getByRole('button',{name:'Delete session'}).click();
  await dismissed;
  expect(deletes).toBe(0);
  expect(await page.locator('.session-row.active').innerText()).toBe(selected);
});

test('session controls become available after initial selection', async ({page}) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', async route => { await pending; await route.continue(); });
  await page.reload();
  const tools = page.getByRole('button',{name:'Session tools',exact:true});
  try {
    await expect(tools).toBeDisabled();
  } finally {
    release();
  }
  await tools.click();
  await expect(page.getByRole('button',{name:'Command diagnostics',exact:true})).toBeEnabled();
});
