import { test, expect } from './helpers';

test('a broken SSH forward exhausts the stream budget and reconnects on demand', async ({page}) => {
  await page.goto('/api/health');
  let attempts = 0;
  let broken = true;
  await page.route('**/api/sessions/*/events?*', route => {
    attempts++;
    return broken ? route.abort('connectionreset') : route.continue();
  });
  await page.goto('/');
  const notice = page.getByRole('status').filter({hasText: 'Live updates disconnected.'});
  await expect(notice).toContainText('Automatic retries stopped.', {timeout:12000});
  expect(attempts).toBe(4);
  await expect(notice).toContainText('Termius');
  const input = page.getByRole('textbox', {name:'Message',exact:true});
  await input.fill('Keep this unsent draft.');
  broken = false;
  await page.getByRole('button', {name:'Reconnect live updates'}).click();
  await expect(notice).toBeHidden();
  await expect.poll(()=>attempts).toBe(5);
  await expect(input).toHaveValue('Keep this unsent draft.');
});

test('response loss after a committed message warns about uncertain delivery and never resends', async ({page}) => {
  let posted = 0;
  await page.route('**/api/sessions/*/messages', async route => {
    posted++;
    const response = await route.fetch();
    expect(response.ok()).toBeTruthy();
    await route.abort('connectionreset');
  });
  await page.getByLabel('Message',{exact:true}).fill('Hello from the interrupted forward.');
  await page.getByRole('button',{name:'RUN',exact:true}).click();
  await expect(page.getByRole('alert')).toContainText('POST /api/sessions/:session/messages');
  await expect(page.getByRole('alert')).toContainText('Delivery is uncertain');
  await page.reload();
  await expect(page.locator('.message.user')).toHaveCount(1);
  await expect(page.locator('.message.assistant').last()).toBeVisible();
  expect(posted).toBe(1);
});

test('startup connection failure recovers with the existing pairing', async ({page})=>{
  let available=false;
  await page.route('**/api/config',route=>available?route.continue():route.abort('internetdisconnected'));
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('GET /api/config');
  available=true;
  await page.getByRole('button',{name:'Reconnect workspace'}).click();
  await expect(page.locator('.session-row.active')).toHaveCount(1);
  await expect(page.getByRole('button',{name:'Reconnect workspace'})).toBeHidden();
});

test('a Chromium network disconnect shows a transport warning and restores the same live session', async ({page,context})=>{
  const draft=page.getByLabel('Message',{exact:true});
  await draft.fill('Keep the draft while offline.');
  const active=await page.locator('.session-row.active').innerText();
  try {
    await context.setOffline(true);
    await expect(page.getByRole('status').filter({hasText:'Live updates disconnected.'})).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  await expect(page.getByText('Live updates disconnected.',{exact:false})).toBeHidden();
  await expect(draft).toHaveValue('Keep the draft while offline.');
  expect(await page.locator('.session-row.active').innerText()).toBe(active);
});
