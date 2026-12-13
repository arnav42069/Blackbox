import type { CDPSession, Locator, Page } from '@playwright/test';
import { test, expect } from './helpers';

async function swipe(cdp: CDPSession, target: Locator, deltaY: number) {
  const box = await target.boundingBox();
  if (!box) throw new Error('Scroll target is hidden');
  // A tap during momentum scrolling can stop the swipe instead of activating the drawer.
  const scroll = await target.evaluateHandle(el => {
    const state = { ended: false };
    el.addEventListener('scrollend', () => { state.ended = true; }, { once: true });
    return state;
  });
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2 - deltaY / 2;
  await cdp.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x,y}]});
  for (let step = 1; step <= 8; step++) {
    await cdp.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x,y:y+deltaY*step/8}]});
    await new Promise(resolve => setTimeout(resolve, 30));
  }
  await cdp.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await expect.poll(() => scroll.evaluate(state => state.ended)).toBe(true);
  await scroll.dispose();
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
  expect(await offset(transcript)).toBeGreaterThanOrEqual(position-2);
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

async function openLongTranscript(page: Page) {
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const session = await response.json();
    session.messages = [{
      id: 'reading', role: 'user', content: 'Sample paragraph. '.repeat(350),
      metadata: {}, created_at: 1, attachment_ids: [],
    }];
    await route.fulfill({ response, json: session });
  }, {times: 1});
  await page.locator('.session-row.active').click();
  const transcript = page.locator('.transcript');
  await expect(transcript.locator('.message.user')).toBeVisible();
  return transcript;
}

test('rotation keeps the reading position and respects a new portrait position', async ({page}) => {
  const landscape = {width: 844, height: 390};
  const portrait = {width: 390, height: 844};
  await page.setViewportSize(landscape);
  const transcript = await openLongTranscript(page);
  const settle = () => page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
  });
  async function rotate(size: typeof landscape) {
    await page.setViewportSize(size);
    await expect(page.locator('.workbench')).toHaveCSS('height', size.height + 'px');
    await settle();
  }
  await settle();
  await transcript.evaluate(el => { el.scrollTop = el.scrollHeight - el.clientHeight - 180; });
  await settle();
  const original = await offset(transcript);
  expect(original).toBeGreaterThan(500);
  await rotate(portrait);
  await rotate(landscape);
  expect(Math.abs(await offset(transcript) - original)).toBeLessThanOrEqual(2);
  await rotate(portrait);
  await transcript.evaluate(el => { el.scrollTop = 0; });
  await settle();
  await rotate(landscape);
  expect(await offset(transcript)).toBe(0);
});

for (const [width, height, keyboardHeight] of [[390, 844, 490], [844, 390, 190]]) {
  test('keyboard preserves latest reply and older reading position at ' + width, async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    const transcript = await openLongTranscript(page);
    await page.setViewportSize({ width, height });
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('draft in progress');
    const gap = () => transcript.evaluate(el => el.scrollHeight - el.clientHeight - el.scrollTop);
    async function resize(visible: number) {
      await page.evaluate(size => {
        const viewport = window.visualViewport!;
        Object.defineProperty(viewport, 'height', {configurable: true, value: size});
        viewport.dispatchEvent(new Event('resize'));
      }, visible);
      await expect(page.locator('.workbench')).toHaveCSS('height', visible + 'px');
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    await resize(height);
    await transcript.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect.poll(gap).toBeLessThanOrEqual(1);
    await resize(keyboardHeight);
    await expect.poll(gap).toBeLessThanOrEqual(1);
    await resize(height);
    await expect.poll(gap).toBeLessThanOrEqual(1);
    await transcript.evaluate(el => { el.scrollTop = 300; });
    await expect.poll(() => offset(transcript)).toBe(300);
    await resize(keyboardHeight);
    expect(await offset(transcript)).toBe(300);
    await resize(height);
    expect(await offset(transcript)).toBe(300);
    await expect(input).toBeFocused();
    await expect(input).toHaveValue('draft in progress');
    if (width === 844) {
      await page.getByRole('button', { name: '+ New session' }).click();
      await expect(transcript.locator('.message.user')).toHaveCount(0);
      await expect(input).toHaveValue('');
      await openLongTranscript(page);
      await expect.poll(gap).toBeLessThanOrEqual(1);
    }
  });
}
