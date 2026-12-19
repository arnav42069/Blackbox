import { test, expect, rePairFixture } from './helpers';

for (const target of ['session', 'session list']) {
  test('confirmed message survives a failed refresh of the ' + target, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('confirmed fixture');
    let posts = 0;
    let reads = 0;
    await page.route('**/api/sessions/*/messages', route => {
      posts++;
      return route.fulfill({ json: { run_id: 'confirmed' } });
    });
    const endpoint = target === 'session' ? '**/api/sessions/*' : '**/api/sessions';
    await page.route(endpoint, route => {
      if (route.request().method() !== 'GET') return route.continue();
      reads++;
      if (reads === 1) return route.fulfill({ status: 503, json: { detail: 'Refresh unavailable' } });
      return route.continue();
    });
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    const warning = page.getByRole('alert').filter({ hasText: 'Refresh unavailable' });
    await expect(warning).toBeVisible();
    await expect(input).toHaveValue('');
    expect(await warning.innerText()).toContain('Message saved');
    await expect(warning).toContainText('Could not refresh the ' + target + '.');
    await expect(warning).not.toContainText('Delivery is uncertain');
    expect(posts).toBe(1);

    await input.fill('next draft');
    const refreshed = page.waitForResponse('**/api/sessions');
    await warning.getByRole('button', { name: 'Refresh session', exact: true }).press('Enter');
    expect((await refreshed).ok()).toBeTruthy();
    await expect(warning).toHaveCount(0);
    await expect(input).toHaveValue('next draft');
    await expect(input).toBeFocused();
    expect(reads).toBe(2);
    expect(posts).toBe(1);
  });
}

test('a delayed refresh failure cannot follow a user to another session', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep in original session');
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  await input.fill('confirmed fixture');
  let posts = 0;
  await page.route('**/api/sessions/*/messages', route => {
    posts++;
    return route.fulfill({ json: { run_id: 'confirmed' } });
  });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*', async route => {
    await gate;
    await route.fulfill({ status: 503, json: { detail: 'Stale refresh' } });
  }, { times: 1 });
  const held = page.waitForRequest('**/api/sessions/*');
  try {
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await held;
    await page.locator('.session-row').nth(1).click();
    await expect(input).toHaveValue('keep in original session');
  } finally {
    release();
  }
  await expect(input).toBeEditable();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(input).toHaveValue('keep in original session');
  expect(posts).toBe(1);
});

test('pairing expiry takes priority after a confirmed message', async ({ page }) => {
  await page.getByLabel('Message', { exact: true }).fill('confirmed fixture');
  let posts = 0;
  await page.route('**/api/sessions/*/messages', route => {
    posts++;
    return route.fulfill({ json: { run_id: 'confirmed' } });
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({ status: 401, json: { detail: 'Pair this tab' } }), { times: 1 });
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Pairing expired');
  await expect(page.getByRole('button', { name: 'Pair tab' })).toBeVisible();
  await expect(page.getByText('Message saved', { exact: false })).toHaveCount(0);
  expect(posts).toBe(1);
});

test('pending sends lock only their session and settle independently', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  const run = page.getByRole('button', { name: 'RUN', exact: true });
  const rows = page.locator('.session-row');
  await input.fill('older draft');
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  await input.fill('newer draft');
  const releases: Array<() => void> = [];
  await page.route('**/api/sessions/*/messages', async route => {
    await new Promise<void>(resolve => releases.push(resolve));
    await route.fulfill({ status: 409, json: { detail: 'Synthetic submission rejected' } });
  });
  try {
    await run.click();
    await expect.poll(() => releases.length).toBe(1);
    await expect(input).toBeDisabled();
    await rows.nth(1).click();
    await expect(input).toHaveValue('older draft');
    await expect(input).toBeEditable({timeout: 2000});
    await expect(page.getByRole('button', {name:'STOP', exact:true})).toHaveCount(0);
    await input.fill('edited older draft');
    await run.click();
    await expect.poll(() => releases.length).toBe(2);
    await rows.first().click();
    await expect(input).toHaveValue('newer draft');
    await expect(input).toBeDisabled();
    const second = page.waitForResponse('**/api/sessions/*/messages');
    releases[1]();
    await (await second).finished();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await expect(input).toBeDisabled();
    await expect(page.getByRole('alert')).toHaveCount(0);
    releases[0]();
    await expect(input).toBeEditable();
    await expect(page.getByRole('alert')).toContainText('Synthetic submission rejected');
    await rows.nth(1).click();
    await expect(input).toHaveValue('edited older draft');
    await expect(input).toBeEditable();
    expect(releases).toHaveLength(2);
  } finally {
    for (const release of releases) release();
  }
});

test('an inactive receipt preserves the current session recovery notice', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  const run = page.getByRole('button', { name: 'RUN', exact: true });
  await input.fill('active draft');
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let writes = 0;
  await page.route('**/api/sessions/*/messages', async route => {
    const index = ++writes;
    if (index === 1) await gate;
    await route.fulfill({ json: { run_id: 'confirmed-' + index } });
  });
  try {
    await input.fill('slow send');
    await run.click();
    await expect.poll(() => writes).toBe(1);
    await page.locator('.session-row').nth(1).click();
    await expect(input).toHaveValue('active draft');
    await page.route('**/api/sessions/*', route =>
      route.fulfill({ status: 503, json: {detail: 'Active read failed'} }), {times: 1});
    await run.click();
    const warning = page.getByRole('alert').filter({ hasText: 'Active read failed' });
    await expect(warning).toBeVisible();
    await input.fill('next draft');
    const list = page.waitForResponse('**/api/sessions');
    release();
    await list;
    await expect(warning).toBeVisible();
    await warning.getByRole('button', {name: 'Refresh session'}).click();
    await expect(warning).toHaveCount(0);
    await expect(input).toHaveValue('next draft');
    expect(writes).toBe(2);
  } finally {
    release();
  }
});

for (const [reason, override] of [
  ['wrong session identity', { id: 'unexpected-session' }],
  ['missing session events', { events: undefined }],
  ['invalid session messages', { messages: {} }],
] as const) {
  test(reason + ' preserves the active draft until navigation succeeds', async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    const rows = page.locator('.session-row');
    await input.fill('first draft');
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect(input).toHaveValue('');
    await input.fill('second draft');
    await page.route('**/api/sessions/*', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), ...override } });
    }, { times: 1 });
    await rows.nth(1).click();
    const warning = page.getByRole('alert').filter({ hasText: 'Could not verify the session' });
    await expect(warning).toBeVisible({ timeout: 2000 });
    await expect(input).toHaveValue('second draft');
    await expect(rows.first()).toHaveClass(/active/);
    await rows.nth(1).click();
    await expect(input).toHaveValue('first draft');
    await expect(warning).toHaveCount(0);
    await rows.first().click();
    await expect(input).toHaveValue('second draft');
  });
}

test('wrong session identity after a confirmed message allows read-only recovery', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  let writes = 0;
  await page.route('**/api/sessions/*/messages', route => {
    writes++;
    return route.fulfill({ json: { run_id: 'confirmed' } });
  });
  await page.route('**/api/sessions/*', route =>
    route.fulfill({ json: { id: 'unexpected-session' } }), { times: 1 });
  await input.fill('confirmed draft');
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  const warning = page.getByRole('alert').filter({ hasText: 'Could not verify the session' });
  await expect(warning).toContainText('Message saved');
  await expect(input).toHaveValue('');
  await input.fill('next draft');
  await warning.getByRole('button', { name: 'Refresh session', exact: true }).click();
  await expect(warning).toHaveCount(0);
  await expect(input).toHaveValue('next draft');
  expect(writes).toBe(1);
});

for (const [kind, payload, warningText] of [
  ['invalid', {}, 'Could not verify the session list'],
  ['empty', [], 'out of date'],
] as const) {
  test(kind + ' session list after a confirmed message retains rows and retries reads only', async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    const rows = page.locator('.session-row');
    const before = await rows.allTextContents();
    let writes = 0;
    await page.route('**/api/sessions/*/messages', route => {
      writes++;
      return route.fulfill({ json: { run_id: 'confirmed' } });
    });
    await page.route('**/api/sessions', route => route.fulfill({ json: payload }), { times: 1 });
    await input.fill('saved draft');
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    const warning = page.getByRole('alert').filter({ hasText: warningText });
    await expect(warning).toContainText('Message saved', { timeout: 2500 });
    expect(await rows.allTextContents()).toEqual(before);
    await input.fill('next draft');
    await warning.getByRole('button', { name: 'Refresh session', exact: true }).click();
    await expect(warning).toHaveCount(0);
    await expect(input).toHaveValue('next draft');
    expect(writes).toBe(1);
  });
}

for (const [kind, payload] of [
  ['object', {}], ['blank id', [{ id: ' ' }]], ['null row', [null]],
  ['duplicate ids', [{ id: 'a' }, { id: 'a' }]],
] as const) {
  test('invalid session list at startup creates no session for ' + kind, async ({ page }) => {
    let writes = 0;
    let reads = 0;
    await page.route('**/api/sessions', route => {
      if (route.request().method() !== 'GET') {
        writes++;
        return route.abort();
      }
      if (++reads === 1) return route.fulfill({ json: payload });
      return route.continue();
    });
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Could not verify the session list', { timeout: 2500 });
    await page.getByRole('button', { name: 'Reconnect workspace' }).click();
    await expect(page.locator('.session-row.active')).toHaveCount(1);
    expect(writes).toBe(0);
    expect(reads).toBe(2);
  });
}

for (const saved of [false, true]) {
  test('keyboard dismissal resumes editing after ' + (saved ? 'failed refresh' : 'rejection'), async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('fixture draft');
    let posts = 0;
    await page.route('**/api/sessions/*/messages', route => {
      posts++;
      return route.fulfill(saved
        ? { json: { run_id: 'confirmed' } }
        : { status: 409, json: { detail: 'Synthetic rejection' } });
    });
    if (saved) await page.route('**/api/sessions/*', route =>
      route.fulfill({ status: 503, json: { detail: 'Refresh unavailable' } }));
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    const dismiss = page.getByRole('button', {
      name: saved ? 'Dismiss message refresh error' : 'Dismiss error', exact: true,
    });
    await expect(dismiss).toBeVisible();
    if (saved) await input.fill('next draft');
    await dismiss.press('Enter');
    await expect(dismiss).toHaveCount(0);
    await expect(input).toHaveValue(saved ? 'next draft' : 'fixture draft');
    await expect(input).toBeFocused({ timeout: 1500 });
    expect(posts).toBe(1);
  });
}

for (const method of ['keyboard', 'pointer']) {
  test('mobile session failure dismissed by ' + method, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('unsent draft');
    await page.getByRole('button', { name: 'Open Sessions', exact: true }).click({ timeout: 3000 });
    const active = page.locator('.session-row.active');
    const original = await active.elementHandle();
    await page.route('**/api/sessions/*', route =>
      route.fulfill({ status: 503, json: { detail: 'Selection unavailable' } }), { times: 1 });
    await page.locator('.session-row.active').click();
    await expect(page.getByRole('alert')).toContainText('Selection unavailable');
    await expect(page.locator('#workspace-sessions')).not.toHaveClass(/open/);
    await page.getByRole('alert').click({ trial: true, timeout: 2000 });
    const dismiss = page.getByRole('button', { name: 'Dismiss session error' });
    if (method === 'keyboard') {
      await dismiss.press('Enter');
      await expect(input).toBeFocused();
    } else {
      await dismiss.click({ timeout: 2000 });
      await expect(input).not.toBeFocused();
    }
    await expect(dismiss).toHaveCount(0);
    await expect(input).toHaveValue('unsent draft');
    expect(await original.evaluate(row => row.matches(".session-row.active"))).toBe(true);
  });
}

for (const status of [200, 409]) {
  test('expired submission preserves a re-paired draft ' + status, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('pending draft');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let posts = 0;
    await page.route('**/api/sessions/*/messages', async route => {
      posts++;
      await held;
      await route.fulfill({ status, json: status === 200
        ? { run_id: 'old' } : { detail: 'Expired rejection' } });
    });
    const settled = page.waitForResponse('**/api/sessions/*/messages');
    try {
      await page.getByRole('button', { name: 'RUN', exact: true }).click();
      await expect.poll(() => posts).toBe(1);
      await page.route('**/api/sessions/*', route =>
        route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
      await page.locator('.session-row.active').click();
      await rePairFixture(page);
      await expect(input).toBeEditable({ timeout: 2000 });
      await expect(input).toHaveValue('pending draft');
      await input.fill('new draft');
    } finally {
      release();
    }
    await (await settled).finished();
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await expect(input).toHaveValue('new draft');
    await expect(page.getByText('Expired rejection', { exact: false })).toHaveCount(0);
    expect(posts).toBe(1);
  });
}

test('same-turn composer submissions issue one write and allow explicit retry', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('only once');
  let posts = 0;
  await page.route('**/api/sessions/*/messages', route => {
    posts++;
    return route.fulfill({ status: 409, json: { detail: 'Fixture rejected' } });
  });
  const form = page.locator('form.composer');
  await form.evaluate((node: HTMLFormElement) => {
    node.requestSubmit();
    node.requestSubmit();
  });
  await expect(page.getByRole('alert')).toContainText('Fixture rejected');
  await expect(input).toBeEnabled();
  await expect(input).toHaveValue('only once');
  expect(posts).toBe(1);
  await page.getByRole('button', { name: 'RUN', exact: true }).click();
  await expect.poll(() => posts).toBe(2);
});

test('immediate submission uses the edited composer text', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('previous fixture');
  let submitted = '';
  await page.route('**/api/sessions/*/messages', route => {
    submitted = route.request().postDataBuffer()?.toString() ?? '';
    return route.fulfill({ status: 409, json: { detail: 'Fixture rejected' } });
  });
  await input.evaluate((node: HTMLTextAreaElement) => {
    node.value = 'revised fixture';
    node.dispatchEvent(new Event('input', { bubbles: true }));
    node.form!.requestSubmit();
  });
  await expect(page.getByRole('alert')).toContainText('Fixture rejected');
  expect(submitted).toContain('revised fixture');
  expect(submitted).not.toContain('previous fixture');
  await expect(input).toHaveValue('revised fixture');
});

test('confirmed submission preserves a newer edit before pending render', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('submitted fixture');
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/messages', async route => {
    await held;
    await route.fulfill({ json: { run_id: 'fixture' } });
  });
  try {
    await input.evaluate((node: HTMLTextAreaElement) => {
      node.form!.requestSubmit();
      node.value = 'next draft';
      node.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await expect(input).toBeDisabled();
  } finally {
    release();
  }
  await expect(input).toBeEditable();
  await expect(input).toHaveValue('next draft');
  await page.locator('.session-row.active').click();
  await expect(input).toHaveValue('next draft');
});

test('re-pairing hides previous session content until fresh selection', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('private fixture draft');
  await page.route('**/api/sessions/*', route => route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
  await page.locator('.session-row.active').click();
  await expect(input).toBeHidden();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    await held;
    await route.continue();
  }, { times: 1 });
  const pairing = rePairFixture(page);
  try {
    await expect(input).toBeVisible();
    await expect(input).toBeDisabled({ timeout: 1500 });
    await expect(input).toHaveValue('');
    await expect(page.locator('.session-row')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'RUN', exact: true })).toBeDisabled();
  } finally {
    release();
    await pairing;
  }
  await expect(input).toHaveValue('private fixture draft');
  await expect(input).toBeEditable();
});

test('retry uses the refreshed message identity only on explicit request', async ({page}) => {
  await page.route("**/api/models", route => route.fulfill({json:[{name:"fixture:4b"}, {name:"alternate:4b"}]}));
  const attempts: unknown[] = [];
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const refreshed = attempts.length > 0;
    await route.fulfill({json:{
      ...await response.json(),
      latest_user_message_id:refreshed ? 'new-id' : 'old-id',
      model:refreshed ? 'alternate:4b' : 'fixture:4b',
    }});
  });
  await page.reload();
  await page.route('**/api/sessions/*/retry', route => {
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      return route.fulfill({status:409,json:{error:{code:'SESSION_CHANGED',message:'The last message changed.'}}});
    }
    return route.fulfill({json:{run_id:'retry-run'}});
  });
  const input = page.getByLabel('Message', {exact:true});
  await input.fill('unsent text');
  const retry = async () => {
    await page.getByRole('button', {name:'Session tools',exact:true}).click();
    await page.getByRole('button', {name:'Retry last message'}).click();
  };
  await retry();
  const warning = page.getByRole('alert').filter({hasText:'The last message changed.'});
  await expect(warning).toBeVisible();
  await expect(page.getByLabel('Model',{exact:true})).toHaveValue('alternate:4b');
  await expect(input).toHaveValue('unsent text');
  expect(attempts).toEqual([{expected_model:'fixture:4b',expected_message_id:'old-id'}]);
  await retry();
  await expect.poll(() => attempts.length).toBe(2);
  await expect(warning).toHaveCount(0);
  await expect(input).toHaveValue('unsent text');
  expect(attempts[1]).toEqual({expected_model:'alternate:4b',expected_message_id:'new-id'});
});
