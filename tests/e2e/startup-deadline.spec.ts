import {test, expect, rePairFixture} from './helpers';

for (const path of ['config', 'preflight', 'models', 'sessions', 'sessions/*']) {
  test('stalled startup recovers by keyboard without writes for ' + path, async ({page}) => {
    let reads = 0;
    let posts = 0;
    let lists = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.clock.install();
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        posts++;
        return route.abort();
      }
      lists++;
      await route.continue();
    });
    await page.route('**/api/' + path, async route => {
      if (route.request().method() !== 'GET') return route.fallback();
      if (++reads === 1) {
        await held;
        return route.fulfill({json: []});
      }
      await route.fallback();
    });
    try {
      await page.reload();
      await expect.poll(() => reads).toBe(1);
      await page.clock.fastForward(16000);
      const reconnect = page.getByRole('button', {name: 'Reconnect workspace'});
      await expect(reconnect).toBeEnabled();
      expect(lists).toBe(path === 'sessions/*' ? 1 : 0);
      await reconnect.press('Enter');
      await expect(page.locator('.session-row.active')).toHaveCount(1);
      await expect(page.getByLabel('Message', {exact: true})).toBeFocused();
      expect(reads).toBe(2);
      expect(lists).toBe(path === 'sessions/*' ? 2 : 1);
    } finally {
      release();
    }
    expect(posts).toBe(0);
  });
}

test('pairing expiry cancels an obsolete startup configuration read', async ({page}) => {
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let requests = 0;
  await page.route('**/api/config', async route => {
    await held;
    await route.fulfill({json: {}});
  });
  await page.route('**/api/sessions', route => {
    requests++;
    return route.abort();
  });
  const started = page.waitForRequest(r => r.url().endsWith('/api/config'));
  const cancelled = page.waitForEvent('requestfailed', {
    predicate: r => r.url().endsWith('/api/config'), timeout: 5000
  });
  try {
    await page.reload();
    await started;
    await page.evaluate(() => window.dispatchEvent(new Event('blackbox-pairing-expired')));
    await expect(page.locator('.pair-screen')).toBeVisible();
    await cancelled;
  } finally {
    release();
  }
  await expect(page.getByRole('button', {name: 'Reconnect workspace'})).toHaveCount(0);
  expect(requests).toBe(0);
});

test('stalled list after confirmed creation retains a reachable row and never replays', async ({page}) => {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  const add = page.getByRole('button', {name: '+ New session'});
  let reads = 0;
  let writes = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.clock.install();
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      writes++;
      return route.continue();
    }
    if (++reads === 1) {
      await held;
      return route.fulfill({json: []});
    }
    await route.continue();
  });
  try {
    await add.click();
    await expect.poll(() => reads).toBe(1);
    await page.clock.fastForward(16000);
    await expect(add).toBeEnabled();
    await expect(rows).toHaveCount(count + 1);
    await expect(rows.first()).toHaveClass(/active/);
    await page.getByRole('button', {name: 'Refresh session list', exact: true}).press('Enter');
    await expect(page.getByText(/Workspace read timed out/)).toHaveCount(0);
  } finally {
    release();
  }
  await expect(rows).toHaveCount(count + 1);
  expect([reads, writes]).toEqual([2, 1]);
});

test('stalled snapshot after a saved message retries reads and keeps the next draft', async ({page}) => {
  let posts = 0;
  let reads = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.clock.install();
  await page.route('**/api/sessions/*/messages', route => {
    posts++;
    return route.fulfill({json: {run_id: 'confirmed'}});
  });
  await page.route('**/api/sessions/*', async route => {
    if (++reads === 1) await held;
    await route.continue();
  });
  const input = page.getByLabel('Message', {exact: true});
  try {
    await input.fill('saved fixture');
    await page.getByRole('button', {name: 'RUN', exact: true}).click();
    await expect.poll(() => reads).toBe(1);
    await page.clock.fastForward(16000);
    const warning = page.getByRole('alert').filter({hasText: 'Message saved'});
    await expect(warning).toContainText('Workspace read timed out');
    await input.fill('next draft');
    await warning.getByRole('button', {name: 'Refresh session', exact: true}).press('Enter');
    await expect(warning).toHaveCount(0);
    await expect(input).toBeFocused();
  } finally {
    release();
  }
  await expect(input).toHaveValue('next draft');
  expect([reads, posts]).toEqual([2, 1]);
});

test('empty reconnect after confirmed startup creation cannot post again', async ({page}) => {
  let lists = 0;
  let posts = 0;
  await page.route('**/api/sessions', route => {
    if (route.request().method() === 'POST') {
      if (++posts > 1) return route.abort();
      return route.continue();
    }
    lists++;
    if (lists === 1 || lists === 3) return route.fulfill({json: []});
    return route.continue();
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({status: 503, json: {detail: 'Detail unavailable'}}), {times: 1});
  await page.reload();
  const retry = page.getByRole('button', {name: 'Reconnect workspace'});
  await expect(page.getByText(/Session created, but it could not be opened/)).toBeVisible();
  const rows = page.locator('.session-row');
  const count = await rows.count();
  expect(count).toBeGreaterThan(0);
  await retry.press('Enter');
  await expect(page.getByText(/session list is out of date/i)).toBeVisible({timeout: 3000});
  await expect(rows).toHaveCount(count);
  await retry.press('Enter');
  await expect(rows.first()).toHaveClass(/active/);
  await expect(retry).toHaveCount(0);
  expect([lists, posts]).toEqual([4, 1]);
});

for (const failed of [false, true]) {
  test('late reconnect preserves newer navigation on ' + (failed ? 'failure' : 'success'), async ({page}) => {
    let lists = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/sessions/*', route =>
      route.fulfill({status: 503, json: {detail: 'Detail unavailable'}}), {times: 1});
    await page.route('**/api/sessions', async route => {
      if (++lists === 2) {
        await held;
        if (failed) return route.fulfill({status: 503, json: {detail: 'Late failure'}});
      }
      await route.continue();
    });
    await page.reload();
    const rows = page.locator('.session-row');
    const input = page.getByLabel('Message', {exact: true});
    const retry = page.getByRole('button', {name: 'Reconnect workspace'});
    try {
      await retry.click();
      await expect.poll(() => lists).toBe(2);
      await rows.nth(1).click();
      await expect(rows.nth(1)).toHaveClass(/active/);
      await input.fill('stay in my choice');
    } finally {
      release();
    }
    await expect(page.getByRole('button', {name: '+ New session'})).toBeEnabled();
    await expect(rows.nth(1)).toHaveClass(/active/, {timeout: 1500});
    await expect(input).toHaveValue('stay in my choice');
    await expect(retry).toHaveCount(0, {timeout: 1500});
  });
}

for (const late of [true, false]) {
  test('configuration retry preserves navigation with late failure ' + late, async ({page}) => {
    let configs = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/config', async route => {
      if (++configs !== 2) return route.continue();
      if (late) await held;
      await route.fulfill({status: 503, json: {detail: 'Configuration offline'}});
    });
    await page.route('**/api/sessions/*', route =>
      route.fulfill({status: 503, json: {detail: 'Detail unavailable'}}), {times: 1});
    await page.reload();
    const rows = page.locator('.session-row');
    const retry = page.getByRole('button', {name: 'Reconnect workspace'});
    const warning = page.getByText(/Configuration offline/);
    const input = page.getByLabel('Message', {exact: true});
    try {
      await retry.click();
      await expect.poll(() => configs).toBe(2);
      if (!late) await expect(warning).toBeVisible();
      await rows.nth(1).click();
      await expect(rows.nth(1)).toHaveClass(/active/);
      await input.fill('keep current draft');
    } finally {
      release();
    }
    await expect(warning).toBeVisible();
    await retry.press('Enter');
    await expect(retry).toHaveCount(0);
    await expect(input).toBeFocused();
    await expect(rows.nth(1)).toHaveClass(/active/);
    await expect(input).toHaveValue('keep current draft');
    expect(configs).toBe(3);
  });
}

test('late reconnect configuration cannot replace a newer confirmed preference', async ({page}) => {
  let reads = 0;
  let writes = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    if (route.request().method() === 'PATCH') {
      writes++;
      return route.fulfill({json: route.request().postDataJSON()});
    }
    const config = await (await route.fetch()).json();
    if (++reads === 2) await held;
    return route.fulfill({json: {...config, visual_effects: false}});
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({status: 503, json: {detail: 'Detail unavailable'}}), {times: 1});
  await page.reload();
  const main = page.locator('main');
  try {
    await page.getByRole('button', {name: 'Reconnect workspace'}).click();
    await expect.poll(() => reads).toBe(2);
    await page.getByRole('button', {name: 'Settings', exact: true}).click();
    await page.getByLabel('Subtle header texture').check();
    await page.getByRole('button', {name: 'Save settings'}).click();
    await expect(main).toHaveClass(/effects/);
  } finally {
    release();
  }
  await expect(page.locator('.session-row.active')).toHaveCount(1);
  await expect(main).toHaveClass(/effects/);
  expect(writes).toBe(1);
});

for (const recovery of ['retry', 'manual choice', 'pairing reset']) {
  test('partial reconnect retains a confirmed session until ' + recovery, async ({page}) => {
    let lists = 0;
    let posts = 0;
    let prior: unknown[] = [];
    let createdID = '';
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        posts++;
        const response = await route.fetch();
        createdID = (await response.json()).id;
        return route.fulfill({response});
      }
      switch (++lists) {
        case 1:
          prior = await (await route.fetch()).json();
          return route.fulfill({json: []});
        case 2:
          return route.fulfill({status: 503, json: {detail: 'List unavailable'}});
        case 3:
          return route.fulfill({json: prior});
        default:
          const list = await (await route.fetch()).json();
          const created = list.find((row: {id: string}) => row.id === createdID);
          return route.fulfill({json: [...prior, created]});
      }
    });
    await page.route('**/api/sessions/*', route =>
      route.fulfill({status: 503, json: {detail: 'Detail unavailable'}}), {times: 2});
    await page.reload();
    const retry = page.getByRole('button', {name: 'Reconnect workspace'});
    const rows = page.locator('.session-row');
    await expect(retry).toBeVisible();
    expect(prior.length).toBeGreaterThan(0);
    await expect(rows).toHaveCount(1);
    await retry.click();
    await expect(page.getByText(/session list is out of date/i)).toBeVisible();
    await expect(rows).toHaveCount(1);
    await retry.click();
    await expect(rows).toHaveCount(prior.length + 1);
    await expect(page.getByText(/Detail unavailable/)).toBeVisible();
    if (recovery === 'manual choice') {
      await rows.first().click();
      await expect(rows.first()).toHaveClass(/active/);
    } else if (recovery === 'pairing reset') {
      await page.evaluate(() => window.dispatchEvent(new Event('blackbox-pairing-expired')));
      await expect(page.locator('.pair-screen')).toBeVisible();
      await rePairFixture(page);
      await expect(rows.first()).toHaveClass(/active/);
    } else {
      await retry.click();
      await expect(rows.last()).toHaveClass(/active/, {timeout: 2500});
    }
    await expect(retry).toHaveCount(0);
    expect(posts).toBe(1);
  });
}

for (const dismiss of [false, true]) {
  test('manual creation uncertainty blocks automatic replay with dismissal ' + dismiss, async ({page}) => {
    let posts = 0;
    let lists = 0;
    await page.route('**/api/config', route =>
      route.fulfill({status: 503, json: {detail: 'Configuration unavailable'}}), {times: 1});
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        if (++posts === 1) {
          expect((await route.fetch()).ok()).toBeTruthy();
          return route.abort('connectionreset');
        }
        return route.continue();
      }
      if (++lists === 1) return route.fulfill({json: []});
      await route.continue();
    });
    await page.reload();
    const add = page.getByRole('button', {name: '+ New session'});
    const retry = page.getByRole('button', {name: 'Reconnect workspace'});
    await expect(retry).toBeVisible();
    await add.click();
    const warning = page.getByText(/Delivery is uncertain/);
    await expect(warning).toBeVisible();
    if (dismiss) await page.getByRole('button', {name: 'Dismiss creation error'}).click();
    await retry.press('Enter');
    await expect(page.getByText(/No sessions appeared in this check/)).toBeVisible();
    await expect(retry).toBeFocused();
    await expect(add).toBeEnabled();
    expect([lists, posts]).toEqual([1, 1]);
    await expect(warning).toHaveCount(dismiss ? 0 : 1);
    if (dismiss) {
      await retry.press('Enter');
      await expect(page.getByLabel('Message', {exact: true})).toBeFocused();
    } else {
      await page.getByRole('button', {name: 'Check saved sessions'}).press('Enter');
      await expect(page.getByText(/Session list refreshed/)).toBeVisible();
      await expect(retry).toHaveCount(0);
      await expect(warning).toBeVisible();
      await expect(page.locator('.session-row.active')).toHaveCount(0);
      expect(posts).toBe(1);
      await add.click();
    }
    await expect(page.locator('.session-row.active')).toHaveCount(1);
    await expect(retry).toHaveCount(0);
    expect(posts).toBe(dismiss ? 1 : 2);
  });
}

test('reconnect waits for a pending manual creation after configuration failure', async ({page}) => {
  let configs = 0;
  let posts = 0;
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', route => ++configs === 1
    ? route.fulfill({status: 503, json: {detail: 'Configuration unavailable'}})
    : route.continue());
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      posts++;
      await held;
    }
    await route.continue();
  });
  await page.reload();
  const retry = page.getByRole('button', {name: 'Reconnect workspace'});
  await expect(retry).toBeVisible();
  try {
    await page.getByRole('button', {name: '+ New session'}).click();
    await expect.poll(() => posts).toBe(1);
    await expect(retry).toBeDisabled();
    await retry.press('Enter');
  } finally {
    release();
  }
  await expect(page.locator('.session-row.active')).toHaveCount(1);
  await expect(retry).toBeEnabled();
  expect(configs).toBe(1);
  const input = page.getByLabel('Message', {exact: true});
  await input.fill('draft after creation');
  await retry.press('Enter');
  await expect(retry).toHaveCount(0);
  await expect(input).toHaveValue('draft after creation');
  expect([configs, posts]).toEqual([2, 1]);
});

for (const first of ['check', 'reconnect', 'expired check', 'empty check']) {
  test('overlapping recovery keeps ownership with ' + first, async ({page}) => {
    let lists = 0;
    let posts = 0;
    let configs = 0;
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route('**/api/config', route => ++configs === 1
      ? route.fulfill({status: 503, json: {detail: 'Configuration unavailable'}})
      : route.continue());
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        posts++;
        return route.abort('connectionreset');
      }
      if (++lists === 1) return route.fulfill({json: []});
      if (lists === 2) {
        await held;
        if (first === 'expired check') return route.fulfill({status: 401, json: {detail: 'Pair again'}});
        if (first === 'empty check') return route.fulfill({json: []});
        return route.fulfill({status: 503, json: {detail: 'Held read failed'}});
      }
      await route.continue();
    });
    await page.reload();
    const retry = page.getByRole('button', {name: 'Reconnect workspace'});
    const check = page.getByRole('button', {name: 'Check saved sessions'});
    await expect(retry).toBeVisible();
    await page.getByRole('button', {name: '+ New session'}).click();
    await expect(check).toBeVisible();
    await retry.click();
    await expect(page.getByText(/No sessions appeared/)).toBeVisible();
    const [owner, other] = first !== 'reconnect' ? [check, retry] : [retry, check];
    try {
      await owner.click();
      await expect.poll(() => lists).toBe(2);
      await expect(other).toBeDisabled({timeout: 1500});
      await other.press('Enter');
      await other.evaluate((button: HTMLButtonElement) => button.click());
    } finally {
      release();
    }
    if (first === 'expired check') {
      await expect(page.locator('.pair-screen')).toBeVisible();
      await rePairFixture(page);
      await expect(check).toHaveCount(0);
      await expect(retry).toHaveCount(0);
      await expect(page.getByRole('button', {name: '+ New session'})).toBeEnabled();
      expect(posts).toBe(1);
      return;
    }
    const result = page.getByText(first === 'empty check' ? /No saved sessions appeared/ : /Held read failed/);
    await expect(result).toBeVisible();
    await expect(other).toBeEnabled();
    expect([lists, configs, posts]).toEqual([2, first === 'reconnect' ? 3 : 2, 1]);
    await other.click();
    await expect(page.locator('.session-row').first()).toBeVisible();
    await expect(page.locator('.session-row.active')).toHaveCount(first === 'reconnect' ? 0 : 1);
    await expect(result).toHaveCount(0);
    await expect(page.getByText(/Delivery is uncertain/)).toBeVisible();
    expect([lists, posts]).toEqual([3, 1]);
  });
}

for (const step of ['configuration', 'detail']) {
  test('saved list check keeps unrelated startup failure for ' + step, async ({page}) => {
    const endpoint = step === 'configuration' ? '**/api/config' : '**/api/sessions/*';
    await page.route(endpoint, route =>
      route.fulfill({status: 503, json: {detail: 'Startup unavailable'}}), {times: 1});
    await page.route('**/api/sessions', route => route.request().method() === 'POST'
      ? route.abort('connectionreset') : route.continue());
    await page.reload();
    const warning = page.getByText(/Startup unavailable/);
    await expect(warning).toBeVisible();
    await page.getByRole('button', {name: '+ New session'}).click();
    await page.getByRole('button', {name: 'Check saved sessions'}).click();
    await expect(page.getByText(/Session list refreshed/)).toBeVisible();
    await expect(warning).toBeVisible();
    await expect(page.getByText(/Delivery is uncertain/)).toBeVisible();
    await expect(page.locator('.session-row.active')).toHaveCount(0);
  });
}

test('a partial saved session check retains an unopened confirmed row', async ({page}) => {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  const add = page.getByRole('button', {name: '+ New session'});
  let posts = 0;
  let reads = 0;
  let saved = '';
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      if (++posts === 2) return route.abort('connectionreset');
      const receipt = await route.fetch();
      saved = (await receipt.json()).id;
      return route.fulfill({response: receipt});
    }
    if (++reads === 1) return route.fulfill({status: 503, json: {detail: 'List unavailable'}});
    if (reads === 2 || reads === 3) {
      const list = await (await route.fetch()).json();
      const remaining = list.filter((row: {id: string}) => row.id !== saved);
      if (reads === 3) {
        while (remaining.length < 200) {
          remaining.push({...remaining[0], id: 'page-' + remaining.length, title: 'Recent entry'});
        }
      }
      return route.fulfill({json: remaining});
    }
    return route.continue();
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({status: 503, json: {detail: 'Detail unavailable'}}), {times: 1});
  await add.click();
  await expect(page.getByText(/Detail unavailable/)).toBeVisible();
  await expect(rows).toHaveCount(count + 1);
  await add.click();
  const check = page.getByRole('button', {name: 'Check saved sessions'});
  await check.click();
  await expect(page.getByText(/Could not check saved sessions/)).toBeVisible();
  await expect(rows).toHaveCount(count + 1);
  await check.click();
  const refresh = page.getByRole('button', {name: 'Refresh session list', exact: true});
  await expect(page.getByText(/Showing recent sessions/)).toBeVisible();
  await expect(rows).toHaveCount(200);
  await expect(rows.nth(199)).toContainText('Recent entry');
  await expect(refresh).toBeVisible();
  await check.click();
  await expect(refresh).toHaveCount(0);
  await expect(page.getByText(/Session list refreshed/)).toBeVisible();
  await expect(rows).toHaveCount(count + 1);
  expect([posts, reads]).toEqual([2, 4]);
});

test('superseded creation refresh retains the saved row through detail failure', async ({page}) => {
  const rows = page.locator('.session-row');
  const count = await rows.count();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let id = '';
  let posts = 0;
  let reads = 0;
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      posts++;
      const receipt = await route.fetch();
      id = (await receipt.json()).id;
      return route.fulfill({response: receipt});
    }
    if (++reads === 1) {
      await held;
      return route.continue();
    }
    if (reads === 2) {
      const list = await (await route.fetch()).json();
      return route.fulfill({json: list.filter((row: {id: string}) => row.id !== id)});
    }
    await route.continue();
  });
  await page.route('**/api/sessions/*/messages', route =>
    route.fulfill({json: {run_id: 'confirmed'}}));
  try {
    await page.getByRole('button', {name: '+ New session'}).click();
    await expect.poll(() => reads).toBe(1);
    await page.route('**/api/sessions/' + id, route =>
      route.fulfill({status: 503, json: {detail: 'New detail unavailable'}}), {times: 1});
    const input = page.getByLabel('Message', {exact: true});
    await input.fill('fixture');
    await page.getByRole('button', {name: 'RUN', exact: true}).click();
    await expect.poll(() => reads).toBe(2);
    await expect(input).toBeEditable();
  } finally {
    release();
  }
  await expect(page.getByText(/New detail unavailable/)).toBeVisible();
  await expect(rows).toHaveCount(count + 1, {timeout: 2000});
  await page.getByRole('button', {name: 'Refresh session list', exact: true}).click();
  await expect(page.getByRole('button', {name: 'Refresh session list', exact: true})).toHaveCount(0);
  await expect(rows).toHaveCount(count + 1);
  await rows.first().click();
  await expect(rows.first()).toHaveClass(/active/);
  expect([reads, posts]).toEqual([3, 1]);
});

test('full lists retain an unlisted session until explicit deletion', async ({page}) => {
  const rows = page.locator('.session-row');
  let id = '';
  let reads = 0;
  let posts = 0;
  let deletes = 0;
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') {
      posts++;
      const receipt = await route.fetch();
      id = (await receipt.json()).id;
      return route.fulfill({response: receipt});
    }
    if (++reads === 1) return route.fulfill({status: 503, json: {detail: 'Offline'}});
    const list = await (await route.fetch()).json();
    const prior = list.filter((row: {id: string}) => row.id !== id);
    while (prior.length < 200) prior.push({...prior[0], id: 'fixture-' + prior.length, title: 'Extra row'});
    await route.fulfill({json: prior});
  });
  await page.getByRole('button', {name: '+ New session'}).click();
  await expect(rows.first()).toHaveClass(/active/);
  await expect(page.getByText(/Session created\. Could not refresh/)).toBeVisible();
  await page.route('**/api/sessions/*/messages', route => route.fulfill({json: {run_id: 'confirmed'}}));
  await page.getByLabel('Message', {exact: true}).fill('fixture');
  await page.getByRole('button', {name: 'RUN', exact: true}).click();
  await expect(rows).toHaveCount(200);
  await expect(rows.first()).toHaveClass(/active/);
  await page.route('**/api/sessions/' + id, route => {
    if (route.request().method() !== 'DELETE') return route.continue();
    deletes++;
    return route.fulfill({json: {ok: true}});
  });
  await page.getByRole('button', {name: 'Session tools'}).click();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', {name: 'Delete session'}).click();
  await expect.poll(() => reads).toBe(3);
  await expect(rows.first()).toHaveClass(/active/);
  await expect(rows).toHaveCount(200);
  await expect(page.getByText(/Session created\. Could not refresh/)).toHaveCount(0);
  expect([posts, deletes]).toEqual([1, 1]);
});

for (const source of ['server', 'client', 'lost response']) {
  test('active tail row survives truncation by ' + source, async ({page}) => {
    let reads = 0, posts = 0;
    let created = '';
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        const response = await route.fetch();
        created = (await response.json()).id;
        posts++;
        if (source === 'lost response') return route.abort('connectionreset');
        return route.fulfill({response});
      }
      if (++reads === 2 && source === 'client') return route.fulfill({status: 503, json: {detail: 'List offline'}});
      const pageRows = await (await route.fetch()).json();
      const rows = pageRows.filter((r: {id: string}) => r.id !== created);
      const filler = Array.from({length: 198}, (_, i) => ({...rows[0], id: 'extra-' + i, title: 'row-' + reads + '-' + i}));
      const list = [rows[0], ...filler, rows[1]];
      if (created && source !== 'client') {
        list.unshift(pageRows.find((r: {id: string}) => r.id === created));
        list.pop();
        if (source === 'lost response' && reads === 2) list.pop();
      }
      await route.fulfill({json: list});
    });
    await page.reload();
    const rows = page.locator('.session-row');
    await expect(rows).toHaveCount(200);
    await rows.last().click();
    await expect(rows.last()).toHaveClass(/active/);
    const input = page.getByLabel('Message', {exact: true});
    await input.fill('tail draft');
    if (source === 'lost response') {
      await page.getByRole('button', {name: '+ New session'}).click();
      const check = page.getByRole('button', {name: 'Check saved sessions'});
      await check.click();
      await expect(page.getByText(/active session is missing/)).toBeVisible();
      await check.click();
      await expect(page.getByText(/Showing recent sessions/)).toBeVisible();
      await expect(rows.nth(2)).toContainText('row-3-0');
      await expect(rows).toHaveCount(200);
      await expect(rows.last()).toHaveClass(/active/);
      await expect(input).toHaveValue('tail draft');
      await expect(check).toBeVisible();
      expect(posts).toBe(1);
      return;
    }
    await page.route('**/api/sessions/*', route =>
      route.fulfill({status: 503, json: {detail: 'Detail offline'}}), {times: 1});
    await page.getByRole('button', {name: '+ New session'}).click();
    await expect(page.getByText(/Detail offline/)).toBeVisible();
    await expect(rows.last()).toHaveClass(/active/);
    await expect(input).toHaveValue('tail draft');
    await page.route('**/api/sessions/*/messages', route => route.fulfill({json: {run_id: 'confirmed'}}));
    await page.getByRole('button', {name: 'RUN', exact: true}).click();
    await expect(rows.nth(2)).toContainText('row-3-0');
    await expect(rows).toHaveCount(200);
    await expect(rows.last()).toHaveClass(/active/);
    await rows.first().click();
    await expect(rows.first()).toHaveClass(/active/);
    await expect(rows).toHaveCount(200);
  });
}

test('session reorder keeps keyboard focus and current selection by identity', async ({page}) => {
  let release!: () => void;
  let gate = Promise.resolve();
  let reads = 0;
  await page.route('**/api/sessions', async route => {
    if (route.request().method() === 'POST') return route.abort('connectionreset');
    const list = (await (await route.fetch()).json()).slice(0, 2);
    list[0].title = 'First fixture';
    list[1].title = 'Second fixture';
    list.splice(1, 0, ...Array.from({length: 50}, (_, i) => ({
      ...list[0], id: 'filler-' + i, title: 'Other session ' + i
    })));
    if (++reads % 2 === 0) list.reverse();
    await gate;
    await route.fulfill({json: list});
  });
  await page.reload();
  const rows = page.locator('.session-row');
  const current = page.locator('.session-row[aria-current="true"]');
  await expect(current).toContainText('First fixture');
  await page.getByRole('button', {name: '+ New session'}).click();
  const check = page.getByRole('button', {name: 'Check saved sessions'});
  const target = rows.filter({hasText: 'Second fixture'});
  for (const read of [2, 3, 4, 5, 6]) {
    gate = new Promise<void>(resolve => { release = resolve; });
    const focus = read === 4 ? page.getByLabel('Message', {exact: true}) : target;
    try {
      await check.click();
      await expect.poll(() => reads).toBe(read);
      await focus.focus();
    } finally {
      release();
    }
    await expect(rows.first()).toContainText(read % 2 ? 'First fixture' : 'Second fixture');
    await expect(current).toContainText('First fixture');
    await expect(focus).toBeFocused();
    if (focus === target) await expect(target).toBeInViewport({ratio: 0.95});
  }
  await page.keyboard.press('Enter');
  await expect(current).toContainText('Second fixture');
});

for (const mode of ['desktop', 'drawer']) {
  test('a disappearing focused row returns keyboard navigation to the Sessions panel in ' + mode, async ({page}) => {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let posts = 0, reads = 0;
    await page.route('**/api/sessions', async route => {
      if (route.request().method() === 'POST') {
        posts++;
        return route.abort('connectionreset');
      }
      const list = (await (await route.fetch()).json()).slice(0, 2);
      list[0].title = 'Open fixture';
      if (++reads === 1) return route.fulfill({json: list});
      await held;
      await route.fulfill({json: list.slice(0, 1)});
    });
    await page.reload();
    const rows = page.locator('.session-row');
    await expect(rows.first()).toHaveAttribute('aria-current', 'true');
    const add = page.getByRole('button', {name: '+ New session'});
    const input = page.getByLabel('Message', {exact: true});
    await input.fill('retained draft');
    await add.click();
    try {
      await page.getByRole('button', {name: 'Check saved sessions'}).press('Enter');
      await expect.poll(() => reads).toBe(2);
      if (mode === 'drawer') {
        await page.setViewportSize({width: 390, height: 844});
        await page.getByRole('button', {name: 'Open Sessions', exact: true}).press('Enter');
        await expect(page.locator('.sessions .drawer-close')).toBeFocused();
      }
      await rows.last().focus();
    } finally {
      release();
    }
    await expect(rows).toHaveCount(1);
    const panel = page.locator('#workspace-sessions');
    await expect(panel).toBeFocused();
    await expect(panel).toHaveCSS('outline-style', 'solid');
    await expect(panel).toHaveCSS('outline-offset', '-4px');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Tab');
    if (mode === 'drawer') {
      await expect(panel.getByRole('button', {name: 'Close'})).toBeFocused();
      await page.keyboard.press('Escape');
      await expect(page.getByRole('button', {name: 'Open Sessions', exact: true})).toBeFocused();
      await expect(input).toHaveValue('retained draft');
      expect(posts).toBe(1);
      return;
    }
    await expect(add).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(rows.first()).toBeFocused();
    await expect(rows.first()).toHaveCSS('outline-style', 'solid');
    await expect(rows.first()).toHaveCSS('outline-offset', '-4px');
    await expect(rows.first()).toHaveAttribute('aria-current', 'true');
    expect(posts).toBe(1);
  });
}
