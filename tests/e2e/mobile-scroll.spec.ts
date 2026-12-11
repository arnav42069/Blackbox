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
  await swipe(cdp,activity,-100);
  await expect.poll(()=>offset(activity)).toBeGreaterThan(0);
  await page.locator('.activity').getByRole('button',{name:'Close'}).tap();
  const position=await offset(transcript);
  await page.setViewportSize({width:390,height:844});
  await page.setViewportSize({width:844,height:390});
  expect(await offset(transcript)).toBeGreaterThan(0);
  expect(await offset(transcript)).toBeLessThanOrEqual(position+2);
  expect(await page.evaluate(()=>window.scrollY)).toBe(0);
});
