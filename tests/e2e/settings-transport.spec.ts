import {test, expect} from './helpers';

test('SSH profile lookup reports a disconnected request and an empty result inside Settings', async ({page})=>{
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings'});
  const check=dialog.getByRole('button',{name:'Check SSH profiles'});
  let reads=0;
  await page.route('**/api/ssh-profiles', route=>{
    reads++;
    return reads===1 ? route.abort('connectionreset') : route.continue();
  });
  await check.click();
  await expect(dialog.getByRole('alert').filter({hasText:'GET /api/ssh-profiles'})).toBeVisible();
  await check.click();
  await expect(dialog.getByText('No SSH profiles configured.',{exact:true})).toBeVisible();
  expect(reads).toBe(2);
});

test('a catalog refresh outage preserves the capability probe result', async ({page})=>{
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings'});
  const post='**/api/models/*/probe';
  let sent=0;
  await page.route(post, route=>{
    sent++;
    return route.continue();
  });
  await page.route('**/api/preflight',route=>route.abort('connectionreset'));
  await dialog.getByRole('button',{name:'Probe capabilities'}).click();
  await expect(dialog.getByText(/Vision verified.*Tools probe failed/)).toBeVisible();
  await expect(dialog.getByRole('alert').filter({hasText:'GET /api/preflight'})).toBeVisible();
  expect(sent).toBe(1);
});

test('probe follows a changed Settings model and distinguishes declared and requested context', async ({page})=>{
  // The second catalog entry is a UI fixture. No provider call should be made for the session's model.
  await page.route('**/api/models',async route=>{
    const response=await route.fetch();
    const models=await response.json();
    await route.fulfill({json:[...models,{name:'alternate:4b',completion_advertised:true,completion_only_advertised:true,
      thinking:false,context_max_advertised:32768}]});
  });
  await page.reload();
  await page.getByRole('button',{name:'Settings',exact:true}).click();
  const dialog=page.getByRole('dialog',{name:'Settings'});
  await dialog.getByLabel('Default model').selectOption('alternate:4b');
  await expect(dialog.getByLabel('Model metadata')).toContainText('Model-declared context limit 32768 tokens');
  let sent=0;
  await page.route('**/api/models/*/probe', async route=>{
    expect(decodeURIComponent(new URL(route.request().url()).pathname)).toBe('/api/models/alternate:4b/probe');
    sent++;
    await route.fulfill({json:{tools:false,vision:false,structured:true,context_requested:8192}});
  });
  await dialog.getByRole('button',{name:'Probe capabilities'}).click();
  await expect(dialog.getByLabel('Model metadata')).toContainText('Requested context 8192 tokens');
  expect(sent).toBe(1);
});
