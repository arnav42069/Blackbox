import type { CDPSession, Locator } from '@playwright/test';
import { test, expect } from './helpers';

async function swipe(cdp: CDPSession, target: Locator, deltaY: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error('Scroll target is hidden');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2 - deltaY / 2;
  await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y}]});
  for (let step = 1; step <= 8; step++) {
    await cdp.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x,y:y+deltaY*step/8}]});
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
}
const offset = (el: Locator) => el.evaluate(node => node.scrollTop);

test.use({hasTouch:true,isMobile:true});
test('landscape swipes scroll each pane independently and retain the transcript on rotation', async ({page}) => {
  await page.evaluate(async () => {
    const headers = {Authorization:'Bearer '+sessionStorage.getItem('blackbox_token'), 'Content-Type':'application/json', 'X-BlackBox-Origin':location.origin};
    for (let i=0;i<32;i++) {
      const response=await fetch('/api/sessions',{method:'POST',headers,body:'{}'});
      if (!response.ok) throw new Error('Unable to create a session');
    }
  });
  await page.reload();
  await page.setViewportSize({width:844,height:390});
  const cdp = await page.context().newCDPSession(page);
  const input=page.getByLabel('Message',{exact:true});
  await input.fill('Run host preflight. '.repeat(250));
  await page.getByRole('button',{name:'RUN',exact:true}).tap();
  await expect(page.locator('.pane-title').filter({hasText:'TERMINAL / CHAT'})).toContainText('Completed');
  const transcript=page.locator('.transcript');
  const sessions=page.locator('.sessions');
  const row=sessions.locator('.session-row').first();
  expect((await row.boundingBox())!.height).toBeGreaterThan(40);
  const beforeRow=(await row.boundingBox())!.y;
  const beforeTranscript=await offset(transcript);
  await swipe(cdp,sessions.locator('.session-list'),-120);
  await expect.poll(async ()=>(await row.boundingBox())!.y).toBeLessThan(beforeRow-50);
  await expect(sessions.getByRole('button',{name:'+ New session'})).toBeInViewport();
  expect(await offset(transcript)).toBe(beforeTranscript);
  const scrolledRow=(await row.boundingBox())!.y;
  await swipe(cdp,transcript,120);
  await expect.poll(()=>offset(transcript)).toBeLessThan(beforeTranscript-50);
  await expect.poll(async ()=>(await row.boundingBox())!.y).toBeLessThanOrEqual(scrolledRow);
  const activity=page.locator('.activity-log');
  if (!(await activity.isVisible())) await page.getByRole('button',{name:'Activity',exact:true}).tap();
  await expect(activity).toBeVisible();
  await expect.poll(()=>activity.evaluate(el=>el.scrollHeight-el.clientHeight)).toBeGreaterThan(50);
  const behindDrawer=await offset(transcript);
  const listPosition=await offset(sessions.locator('.session-list'));
  const initialActivity=await offset(activity);
  const direction=initialActivity>50 ? 100 : -100;
  await swipe(cdp,activity,direction);
  await expect.poll(async()=>((await offset(activity))-initialActivity)*-Math.sign(direction)).toBeGreaterThan(30);
  expect(await offset(transcript)).toBe(behindDrawer);
  expect(await offset(sessions.locator('.session-list'))).toBe(listPosition);
  await page.locator('.activity').getByRole('button',{name:'Close'}).tap();
  await expect(activity).toBeHidden();
  const position=await offset(transcript);
  await page.setViewportSize({width:390,height:844});
  await expect(sessions).toBeHidden();
  await expect(page.locator('.workbench')).toHaveCSS('height','844px');
  await page.getByRole('button',{name:'Open Live Activity'}).tap();
  await expect(activity).toBeInViewport();
  await page.locator('.activity').getByRole('button',{name:'Close'}).tap();
  await expect(activity).toBeHidden();
  await page.setViewportSize({width:844,height:390});
  await expect(sessions).toBeVisible();
  await expect(page.locator('.workbench')).toHaveCSS('height','390px');
  expect(await offset(transcript)).toBeGreaterThan(0);
  expect(await offset(transcript)).toBeLessThanOrEqual(position+2);
  expect(await page.evaluate(()=>window.scrollY)).toBe(0);
});

for (const {width,height,visibleHeight} of [
  {width:390,height:844,visibleHeight:490},
  {width:844,height:390,visibleHeight:190},
]) {
  test(`focused multiline composer fits simulated keyboard viewport at ${width}x${height}`, async ({page}) => {
    await page.setViewportSize({width,height});
    const input = page.getByLabel('Message',{exact:true});
    const draft = 'A line of text\n'.repeat(12);
    await input.tap();
    await input.fill(draft);
    // Simulate visual viewport events only. A physical keyboard still needs device QA.
    await page.evaluate(size => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport,'height',{configurable:true,value:size});
      viewport.dispatchEvent(new Event('resize'));
    },visibleHeight);
    await expect(page.locator('.workbench')).toHaveCSS('height',visibleHeight+'px');
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Object.defineProperty(viewport,'offsetTop',{configurable:true,value:12});
      viewport.dispatchEvent(new Event('scroll'));
    });
    await expect(page.locator('.workbench')).toHaveCSS('top','12px');
    await expect(input).toBeFocused();
    const run = page.getByRole('button',{name:'RUN',exact:true});
    for (const control of [input,run]) {
      const box = (await control.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(12);
      expect(box.y+box.height).toBeLessThanOrEqual(visibleHeight+12);
    }
    await page.evaluate(() => {
      const viewport = window.visualViewport!;
      Reflect.deleteProperty(viewport,'height');
      Reflect.deleteProperty(viewport,'offsetTop');
      viewport.dispatchEvent(new Event('resize'));
    });
    await expect(page.locator('.workbench')).toHaveCSS('height',height+'px');
    await expect(input).toHaveValue(draft);
    await expect(input).toBeFocused();
    expect(await page.evaluate(()=>window.scrollY)).toBe(0);
  });
}

for (const { width, height, visibleHeight } of [
  { width: 844, height: 390, visibleHeight: 190 },
  { width: 390, height: 844, visibleHeight: 490 },
]) {
  test('mobile draft controls remain reachable with previews and a warning at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const input = page.getByLabel('Message', { exact: true });
    const draft = 'Unsent draft line\n'.repeat(12);
    await input.fill(draft);
    let sends = 0;
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
    });
    const buffer = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64');
    await page.locator('input[type=file]').setInputFiles(
      [1, 2, 3, 4, 5].map(n => ({ name: 'draft-' + n + '.png', mimeType: 'image/png', buffer })));
    await expect(page.getByRole('alert')).toContainText('Maximum four');
    await expect(page.locator('.attachment')).toHaveCount(4);
    await input.focus();
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
    const urls = () => page.locator('.attachment img').evaluateAll(nodes => nodes.map(n => n.getAttribute('src')));
    const initial = await urls();
    const run = page.getByRole('button', { name: 'RUN', exact: true });
    const rotated = width === 844 ? 490 : 190;
    for (const size of [visibleHeight, rotated, visibleHeight]) {
      await page.setViewportSize(size === rotated ? { width: height, height: width } : { width, height });
      await page.evaluate(value => {
        const viewport = window.visualViewport!;
        Object.defineProperty(viewport, 'height', { configurable: true, value });
        viewport.dispatchEvent(new Event('resize'));
      }, size);
      await expect(page.locator('.workbench')).toHaveCSS('height', size + 'px');
      for (const control of [input, run]) {
        const box = (await control.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.y + box.height).toBeLessThanOrEqual(size);
      }
      await expect(input).toHaveValue(draft);
      await expect(input).toBeFocused();
      expect(await input.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([7, 7]);
      expect(await urls()).toEqual(initial);
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
    }
    await page.getByRole('button', { name: 'Dismiss input error' }).tap();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await page.getByRole('button', { name: 'Remove draft-4.png' }).tap();
    await expect(page.locator('.attachment')).toHaveCount(3);
    await expect(input).toHaveValue(draft);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    expect(sends).toBe(0);
  });
}
