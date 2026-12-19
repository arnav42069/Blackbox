import type { Locator, Page } from '@playwright/test';
import { test, expect, rePairFixture } from './helpers';

const image = {
  name: 'draft.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhWQAAAAASUVORK5CYII=', 'base64'),
};

async function attach(page: Page) {
  await page.locator('input[type=file]').setInputFiles(image);
  const preview = page.getByAltText('Preview draft.png');
  await expect(preview).toBeVisible();
  return preview;
}

test('refreshing the active row keeps an unsent image in its original session', async ({ page }) => {
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('draft with image');
  const preview = await attach(page);
  const url = await preview.getAttribute('src');
  expect(url).toBeTruthy();
  // On mobile, closing the drawer signals that selection has finished.
  await page.setViewportSize({ width: 390, height: 844 });
  const open = page.getByRole('button', { name: 'Open Sessions' });
  await open.click();
  const refreshed = page.waitForResponse('**/api/sessions/*');
  await page.locator('.session-row.active').click();
  expect((await refreshed).ok()).toBeTruthy();
  await expect(open).toBeVisible();
  await expect(input).toHaveValue('draft with image');
  await expect(preview).toHaveAttribute('src', url!);
  await open.click();
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(open).toBeVisible();
  await expect(input).toHaveValue('');
  await expect(preview).toHaveCount(0);
  expect(sends).toBe(0);
});

test('attachments wait for the first session to load', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/config', async route => {
    await pending;
    await route.continue();
  }, { times: 1 });
  await page.reload();
  const attachButton = page.getByRole('button', { name: 'Attach images' });
  try {
    await expect(page.getByLabel('Message', { exact: true })).toBeDisabled();
    await page.locator('form.composer').evaluate(form => {
      const files = new DataTransfer();
      files.items.add(new File(['fixture'], 'early.png', { type: 'image/png' }));
      form.dispatchEvent(new DragEvent('drop', { dataTransfer: files, bubbles: true, cancelable: true }));
    });
    await expect.soft(attachButton).toBeDisabled({ timeout: 2000 });
    await expect(page.getByAltText('Preview early.png')).toHaveCount(0, { timeout: 2000 });
  } finally {
    release();
  }
  await expect(attachButton).toBeEnabled();
  await attach(page);
});

test('pending submission locks removal and a rejected send restores editing', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('draft to retry');
  const preview = await attach(page);
  const remove = page.getByRole('button', { name: 'Remove draft.png' });
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/messages', async route => {
    await pending;
    await route.fulfill({ status: 409, json: { detail: 'Fixture rejected submission' } });
  });
  const submitted = page.waitForRequest('**/api/sessions/*/messages');
  try {
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await submitted;
    await expect(remove).toBeDisabled();
  } finally {
    release();
  }
  await expect(page.getByRole('alert')).toContainText('Fixture rejected submission');
  await expect(input).toHaveValue('draft to retry');
  await expect(preview).toBeVisible();
  await remove.click();
  await expect(preview).toHaveCount(0);
});

function trackPreviews(page: Page) {
  return page.evaluateHandle(() => {
    const names: string[] = [];
    const create = URL.createObjectURL.bind(URL);
    URL.createObjectURL = file => {
      if (file instanceof File) names.push(file.name);
      return create(file);
    };
    return names;
  });
}

async function pasteImages(input: Locator, replacement: string, extras: ('gif'|'large'|'png'|'empty')[] = []) {
  return input.evaluate((element, { replacement, png, extras }) => {
    const data = new DataTransfer();
    data.setData('text/plain', replacement);
    const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0));
    data.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }));
    for (const extra of extras) {
      const type = extra === 'gif' ? 'image/gif' : 'image/png';
      const content = extra === 'empty' ? new Uint8Array(0) : extra === 'large' ? new Uint8Array(8 * 1024 * 1024 + 1) : bytes;
      data.items.add(new File([content], 'extra.' + type.slice(6), { type }));
    }
    return !element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, { replacement, png: image.buffer.toString('base64'), extras });
}

function selection(input: Locator) {
  return input.evaluate((element: HTMLTextAreaElement) => [element.selectionStart, element.selectionEnd]);
}

test('mixed paste keeps the caret immediately after replaced text', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  for (const replacement of ['NEW', '🌱\r\nnext']) {
    await input.fill('left OLD right');
    await input.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 8));
    await pasteImages(input, replacement);
    const inserted = replacement.replace('\r\n', '\n');
    await expect(input).toHaveValue('left ' + inserted + ' right');
    const cursor = 5 + inserted.length;
    expect(await selection(input)).toEqual([cursor, cursor]);
    await page.keyboard.type('!');
    await expect(input).toHaveValue('left ' + inserted + '! right');
    await expect(page.getByAltText('Preview pasted.png')).toBeVisible();
    await page.getByRole('button', { name: 'Remove pasted.png' }).click();
  }
  expect(sends).toBe(0);
});

test('mixed paste rejects a whole batch before changing selection or previews', async ({ page }) => {
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  const input = page.getByLabel('Message', { exact: true });
  const prior = await attach(page);
  const original = await prior.getAttribute('src');
  await input.fill('left OLD right');
  await input.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 8));
  const created = await trackPreviews(page);
  for (const [extras, warning] of [
    [['empty'], 'empty'],
    [['gif'], 'Only PNG'], [['large'], '8 MiB'], [['png', 'png', 'png'], 'Maximum four'],
  ] as const) {
    await pasteImages(input, 'NEW', [...extras]);
    await expect(page.getByRole('alert')).toContainText(warning);
    await expect(page.getByRole('alert')).toContainText('Nothing was pasted.');
    expect(await input.inputValue()).toBe('left OLD right');
    expect(await selection(input)).toEqual([5, 8]);
    await expect(prior).toHaveAttribute('src', original!);
    await expect(page.locator('.attachment')).toHaveCount(1);
    expect(await created.jsonValue()).toEqual([]);
  }
  await pasteImages(input, 'NEW');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(input).toHaveValue('left NEW right');
  expect(await created.jsonValue()).toEqual(['pasted.png']);
  expect(sends).toBe(0);
});

test('mixed paste respects the message limit without partially changing a draft', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  const limit = await input.evaluate(element => (element as HTMLTextAreaElement).maxLength);
  expect(limit).toBe(16000);
  const prefix = 'x'.repeat(limit - 4);
  await input.fill(prefix + 'ABCD');
  const prior = await attach(page);
  const priorURL = await prior.getAttribute('src');
  let submitted = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) submitted++;
  });
  await input.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(element.maxLength - 4, element.maxLength));
  await pasteImages(input, '12345');
  const pasted = page.getByAltText('Preview pasted.png');
  await expect.soft(page.getByRole('alert')).toContainText(/16,?000/);
  expect.soft((await input.inputValue()).length).toBe(limit);
  expect.soft(await pasted.count()).toBe(0);
  expect((await input.inputValue()) === prefix + 'ABCD').toBe(true);
  expect(await selection(input)).toEqual([limit - 4, limit]);
  await expect(prior).toHaveAttribute('src', priorURL!);
  await expect(pasted).toHaveCount(0);

  await pasteImages(input, '1\r\n34');
  await expect(pasted).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect((await input.inputValue()) === prefix + '1\n34').toBe(true);
  await expect(prior).toHaveAttribute('src', priorURL!);
  expect(submitted).toBe(0);
});

test('picker, paste and drop reject invalid attachments without creating preview URLs', async ({ page }) => {
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  const picker = page.locator('input[type=file]');
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep this draft');
  const preview = await attach(page);
  const original = await preview.getAttribute('src');
  const created = await trackPreviews(page);

  await input.evaluate(element => {
    const data = new DataTransfer();
    data.items.add(new File(['fixture'], 'invalid.gif', { type: 'image/gif' }));
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('alert')).toContainText('Only PNG, JPEG and WebP');
  await input.evaluate(element => {
    const data = new DataTransfer();
    data.items.add(new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }));
    element.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  });
  await expect(page.getByRole('alert')).toContainText('8 MiB');
  await picker.setInputFiles(['two', 'three', 'four', 'five'].map(name => ({ ...image, name: name + '.png' })));
  await expect(page.getByRole('alert')).toContainText('Maximum four images');
  await expect(page.locator('.attachment')).toHaveCount(4);
  await expect(preview).toHaveAttribute('src', original!);
  expect(await created.jsonValue()).toEqual(['two.png', 'three.png', 'four.png']);
  await page.getByRole('button', { name: 'Remove two.png' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await picker.setInputFiles({ ...image, name: 'replacement.png' });
  await expect(page.getByAltText('Preview replacement.png')).toBeVisible();
  await expect(page.locator('.attachment')).toHaveCount(4);
  await expect(input).toHaveValue('keep this draft');
  expect(sends).toBe(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('correcting an attachment preserves an uncertain delivery warning', async ({ page }) => {
  let writes = 0;
  await page.route('**/api/sessions', route => {
    if (route.request().method() !== 'POST') return route.continue();
    writes++;
    return route.abort('connectionreset');
  });
  await page.getByRole('button', { name: '+ New session' }).click();
  const alerts = page.getByRole('alert');
  const uncertain = alerts.filter({ hasText: 'Delivery is uncertain' });
  await expect(uncertain).toBeVisible();
  await page.locator('input[type=file]').setInputFiles({ ...image, name: 'invalid.gif', mimeType: 'image/gif' });
  await expect(alerts.filter({ hasText: 'Only PNG' })).toBeVisible();
  await expect(uncertain).toBeVisible();
  await page.getByLabel('Message', { exact: true }).fill('unrelated edit');
  await expect(alerts.filter({ hasText: 'Only PNG' })).toBeVisible();
  await attach(page);
  await expect(alerts.filter({ hasText: 'Only PNG' })).toHaveCount(0);
  await expect(uncertain).toBeVisible();
  expect(writes).toBe(1);
});

test('keyboard removal and input error dismissal restore editing at the caret', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  await input.fill('left right');
  await input.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 5));
  const preview = await attach(page);
  const remove = page.getByRole('button', { name: 'Remove draft.png' });
  await remove.focus();
  await page.keyboard.press('Enter');
  await expect(preview).toHaveCount(0);
  await expect.soft(input).toBeFocused({ timeout: 1000 });
  expect(await selection(input)).toEqual([5, 5]);

  await page.locator('input[type=file]').setInputFiles({ ...image, name: 'invalid.gif', mimeType: 'image/gif' });
  const dismiss = page.getByRole('button', { name: 'Dismiss input error' });
  await dismiss.focus();
  await page.keyboard.press('Space');
  await expect(dismiss).toHaveCount(0);
  await expect.soft(input).toBeFocused({ timeout: 1000 });
  expect(await selection(input)).toEqual([5, 5]);
  await page.keyboard.type('and ');
  expect(await input.inputValue()).toBe('left and right');
  expect(sends).toBe(0);
});

test('removing one of two equally named images keeps the other previews and caret', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  await input.fill('left right');
  await input.evaluate((element: HTMLTextAreaElement) => element.setSelectionRange(5, 5));
  const picker = page.locator('input[type=file]');
  await picker.setInputFiles([image, image, { ...image, name: 'other.png' }]);
  const previews = page.locator('.attachment img');
  await expect(previews).toHaveCount(3);
  const urls = () => previews.evaluateAll(elements => elements.map(element => element.getAttribute('src')));
  const [first, second, third] = await urls();
  expect(new Set([first, second, third]).size).toBe(3);
  const revoked = await page.evaluateHandle(() => {
    const urls: string[] = [];
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL = url => {
      urls.push(url);
      revoke(url);
    };
    return urls;
  });

  const remove = page.getByRole('button', { name: 'Remove draft.png' });
  for (const position of [1, 2]) {
    const label = 'draft.png, attachment ' + position + ' of 3';
    await expect(page.getByRole('img', { name: 'Preview ' + label, exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove ' + label, exact: true })).toBeVisible();
  }
  await page.getByRole('button', { name: 'Remove draft.png, attachment 2 of 3', exact: true }).press('Space');
  await expect(page.getByRole('button', { name: 'Remove draft.png', exact: true })).toBeVisible();
  await expect(previews).toHaveCount(2);
  expect(await urls()).toEqual([first, third]);
  expect(await revoked.jsonValue()).toEqual([second]);
  await expect(input).toBeFocused();
  expect(await selection(input)).toEqual([5, 5]);
  await page.keyboard.type('and ');
  await expect(input).toHaveValue('left and right');

  await remove.click();
  await expect(previews).toHaveCount(1);
  expect(await urls()).toEqual([third]);
  expect(await revoked.jsonValue()).toEqual([second, first]);
  await expect(input).not.toBeFocused();
  await picker.setInputFiles({ ...image, name: 'invalid.gif', mimeType: 'image/gif' });
  const dismiss = page.getByRole('button', { name: 'Dismiss input error' });
  await dismiss.click();
  await expect(dismiss).toHaveCount(0);
  await expect(input).not.toBeFocused();
  await expect(input).toHaveValue('left and right');
  expect(sends).toBe(0);
});

for (const [name, body] of [
  ['missing run ID', '{"note":"fixture-private-value"}'],
  ['blank run ID', '{"run_id":"  "}'],
  ['malformed JSON', '{"run_id":"fixture-private-value'],
]) {
  test('unconfirmed message receipt keeps the draft and preview for ' + name, async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('check the session before retrying');
    const preview = await attach(page);
    const url = await preview.getAttribute('src');
    let posts = 0;
    await page.route('**/api/sessions/*/messages', route => {
      posts++;
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    });

    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await expect(input).toBeEditable();
    expect.soft(await input.inputValue()).toBe('check the session before retrying');
    const warning = page.getByRole('alert');
    await expect(warning).toContainText('Delivery is uncertain');
    await expect(warning).toContainText('Check the saved session');
    await expect(warning).not.toContainText('fixture-private-value');
    await expect(preview).toHaveAttribute('src', url!);
    await page.getByRole('button', { name: 'Remove draft.png' }).click();
    await expect(preview).toHaveCount(0);
    await expect(warning).toBeVisible();
    expect(posts).toBe(1);
  });
}

test('short desktop windows keep draft controls reachable with wrapped previews', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 480 });
  const input = page.getByLabel('Message', { exact: true });
  const run = page.getByRole('button', { name: 'RUN', exact: true });
  const draft = 'Unsent draft line\n'.repeat(12);
  await input.fill(draft);
  let posts = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) posts++;
  });
  await page.locator('input[type=file]').setInputFiles(
    [1, 2, 3, 4, 5].map(n => ({ ...image, name: 'draft-' + n + '.png' })));
  await expect(page.getByRole('alert')).toContainText('Maximum four');
  await expect(page.locator('.attachment')).toHaveCount(4);
  const urls = () => page.locator('.attachment img').evaluateAll(nodes => nodes.map(n => n.getAttribute('src')));
  const original = await urls();
  await input.focus();
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(7, 7));
  for (const [width, height] of [[1100, 480], [1440, 900], [800, 400]]) {
    await page.setViewportSize({ width, height });
    await expect(input).toBeFocused();
    expect(await input.evaluate((el: HTMLTextAreaElement) => [el.selectionStart, el.selectionEnd])).toEqual([7, 7]);
    for (const control of [input, run]) {
      const box = (await control.boundingBox())!;
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(height);
    }
    expect(await urls()).toEqual(original);
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
  }
  await page.getByRole('button', { name: 'Dismiss input error' }).click();
  const remove = page.getByRole('button', { name: /^Remove draft-/ });
  await remove.first().focus();
  for (let i = 0; i < 4; i++) {
    if (i) await page.keyboard.press('Tab');
    await expect(remove.nth(i)).toBeFocused();
    await expect(remove.nth(i)).toBeInViewport({ ratio: 1 });
  }
  await page.keyboard.press('Enter');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue(draft);
  expect(await urls()).toEqual(original.slice(0, 3));
  expect(posts).toBe(0);
});

test('duplicate attachment names track the remaining preview order', async ({ page }) => {
  await page.locator('input[type=file]').setInputFiles([{ ...image, name: 'first.png' }, image, image]);
  const previews = page.locator('.attachment img');
  await expect(previews).toHaveCount(3);
  const [, second, third] = await previews.evaluateAll(nodes => nodes.map(n => n.getAttribute('src')));
  const preview = (name: string) => page.getByRole('img', { name: 'Preview ' + name, exact: true });
  const remove = (name: string) => page.getByRole('button', { name: 'Remove ' + name, exact: true });
  await expect(preview('draft.png, attachment 3 of 3')).toHaveAttribute('src', third!);
  await remove('first.png').click();
  await expect(preview('draft.png, attachment 1 of 2')).toHaveAttribute('src', second!);
  await expect(preview('draft.png, attachment 2 of 2')).toHaveAttribute('src', third!);
  await remove('draft.png, attachment 1 of 2').press('Enter');
  await expect(preview('draft.png')).toHaveAttribute('src', third!);
  await expect(remove('draft.png')).toBeEnabled();
  await expect(page.getByLabel('Message', { exact: true })).toBeFocused();
});

async function trackImageURLs(page: Page) {
  return page.evaluateHandle(() => {
    const created: string[] = [], revoked: string[] = [];
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = blob => {
      const url = create(blob);
      created.push(url);
      return url;
    };
    URL.revokeObjectURL = url => {
      revoked.push(url);
      revoke(url);
    };
    return { created, revoked };
  });
}

async function openSavedImages(page: Page, ids = ['fixture']) {
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const session = await response.json();
    session.messages = [{
      id: 'fixture-message', role: 'user', content: 'Saved screenshot',
      attachment_ids: ids, metadata: {}, created_at: 1,
    }];
    await route.fulfill({ response, json: session });
  }, { times: 1 });
  await page.locator('.session-row.active').click();
  const message = page.locator('.message.user').filter({ hasText: 'Saved screenshot' });
  await expect(message).toBeVisible();
  return message;
}

test('unreadable saved image can be retried without sending a message', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep this draft');
  const urls = await trackImageURLs(page);
  let posts = 0;
  let reads = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) posts++;
  });
  await page.route('**/api/sessions/*/attachments/fixture', route => {
    reads++;
    return route.fulfill({
      status: 200, contentType: 'image/png',
      body: reads === 1 ? Buffer.from('invalid PNG') : image.buffer,
    });
  });
  const message = await openSavedImages(page);
  const retry = message.getByRole('button', { name: 'Retry image' });
  await expect(retry).toBeVisible();
  const failed = await urls.jsonValue();
  expect(failed.created).toHaveLength(1);
  expect(failed.revoked).toEqual(failed.created);
  expect(reads).toBe(1);
  await retry.click();
  const saved = message.getByRole('img', { name: 'Attached screenshot' });
  await expect(saved).toBeVisible();
  await saved.evaluate((element: HTMLImageElement) => element.decode());
  await expect(input).toHaveValue('keep this draft');
  const recovered = await urls.jsonValue();
  expect(recovered.created).toHaveLength(2);
  expect(recovered.revoked).toEqual(failed.created);
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  await expect.poll(async () => (await urls.jsonValue()).revoked).toEqual(recovered.created);
  expect(reads).toBe(2);
  expect(posts).toBe(0);
});

for (const retry of [false, true]) {
  test('navigation cancels a pending saved image ' + (retry ? 'retry' : 'download'), async ({ page }) => {
    const urls = await trackImageURLs(page);
    const aborted = await page.evaluateHandle(() => {
      const statuses: boolean[] = [];
      const fetch = window.fetch.bind(window);
      window.fetch = (resource, options) => {
        if (typeof resource === 'string' && resource.endsWith('/attachments/fixture')) {
          const index = statuses.push(false) - 1;
          options?.signal?.addEventListener('abort', () => { statuses[index] = true; }, { once: true });
        }
        return fetch(resource, options);
      };
      return statuses;
    });
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const endpoint = '**/api/sessions/*/attachments/fixture';
    let reads = 0;
    await page.route(endpoint, async route => {
      reads++;
      if (retry && reads === 1) return route.fulfill({ status: 503, json: {} });
      await gate;
      await route.fulfill({ contentType: 'image/png', body: image.buffer });
    });
    const input = page.getByLabel('Message', { exact: true });
    try {
      const message = await openSavedImages(page);
      if (retry) await message.getByRole('button', { name: 'Retry image' }).click();
      await expect.poll(() => reads).toBe(retry ? 2 : 1);
      expect((await aborted.jsonValue()).at(-1)).toBe(false);
      await page.getByRole('button', { name: '+ New session' }).click();
      await expect(message).toHaveCount(0);
      await input.fill('second session draft');
      await expect.poll(async () => (await aborted.jsonValue()).at(-1)).toBe(true);
    } finally {
      release();
    }
    await expect(input).toHaveValue('second session draft');
    await expect(page.getByRole('img', { name: 'Attached screenshot' })).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    const result = await urls.jsonValue();
    expect(result.revoked).toEqual(result.created);
  });
}

test('saved image retry respects pairing expiry', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/sessions/*/attachments/fixture', route => {
    reads++;
    return route.fulfill({ status: reads === 1 ? 503 : 401, json: {} });
  });
  const message = await openSavedImages(page);
  await message.getByRole('button', { name: 'Retry image' }).click();
  await expect(page.getByRole('alert')).toContainText('Pairing expired');
  await expect(page.getByRole('button', { name: 'Pair tab' })).toBeVisible();
  await expect(message).toHaveCount(0);
  expect(reads).toBe(2);
});

test('multiple saved images identify the attachment being retried', async ({ page }) => {
  const reads = [0, 0];
  await page.route('**/api/sessions/*/attachments/*', route => {
    const index = route.request().url().endsWith('/first') ? 0 : 1;
    reads[index]++;
    return reads[index] === 1
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({ contentType: 'image/png', body: image.buffer });
  });
  const message = await openSavedImages(page, ['first', 'second']);
  await expect(message.getByRole('button', { name: /^Retry image/ })).toHaveCount(2);
  const retry = (n: number) => message.getByRole('button', { name: 'Retry image ' + n + ' of 2', exact: true });
  const preview = (n: number) => message.getByRole('img', { name: 'Attached screenshot ' + n + ' of 2', exact: true });
  await expect(retry(2)).toBeVisible();
  await retry(2).click();
  await expect(preview(2)).toBeVisible();
  expect(reads).toEqual([1, 2]);
  await retry(1).click();
  await expect(preview(1)).toBeVisible();
  expect(reads).toEqual([2, 2]);
});

for (const failure of ['read', 'preview'] as const) {
  test('mixed paste rolls back a failed image ' + failure, async ({ page }) => {
    const prior = await attach(page);
    const original = await prior.getAttribute('src');
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('left OLD right');
    await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 8));
    let sends = 0;
    page.on('request', request => {
      if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
    });
    const urls = await trackImageURLs(page);
    await page.evaluate(mode => {
      let calls = 0;
      if (mode === 'read') {
        const read = DataTransferItem.prototype.getAsFile;
        DataTransferItem.prototype.getAsFile = function () {
          return ++calls === 2 ? null : read.call(this);
        };
      } else {
        const create = URL.createObjectURL.bind(URL);
        URL.createObjectURL = file => {
          if (++calls === 2) throw new Error('synthetic failure');
          return create(file);
        };
      }
    }, failure);
    await pasteImages(input, 'NEW', ['png']);
    expect(await input.inputValue()).toBe('left OLD right');
    expect(await selection(input)).toEqual([5, 8]);
    await expect(prior).toHaveAttribute('src', original!);
    await expect(page.locator('.attachment')).toHaveCount(1);
    const result = await urls.jsonValue();
    expect(result.created).toHaveLength(failure === 'read' ? 0 : 1);
    expect(result.revoked).toEqual(result.created);
    await expect(page.getByRole('alert')).toContainText('Try again');
    await pasteImages(input, 'NEW', ['png']);
    await expect(input).toHaveValue('left NEW right');
    await expect(page.locator('.attachment')).toHaveCount(3);
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(sends).toBe(0);
  });
}

async function showRunningSession(page: Page) {
  await page.route('**/api/sessions/*', async route => {
    const response = await route.fetch();
    const session = await response.json();
    await route.fulfill({ response, json: { ...session, status: 'running' } });
  }, { times: 1 });
  await page.locator('.session-row.active').click();
  await expect(page.getByRole('button', { name: 'STOP', exact: true })).toBeVisible();
}

test('mixed paste during a run preserves the draft and allows retry when idle', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await showRunningSession(page);
  await input.fill('left OLD right');
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 8));
  const previews = await trackPreviews(page);
  expect(await pasteImages(input, 'NEW')).toBe(true);
  await expect(page.getByRole('alert')).toContainText('after the run');
  await expect(input).toHaveValue('left OLD right');
  expect(await selection(input)).toEqual([5, 8]);
  expect(await previews.jsonValue()).toEqual([]);
  expect(await input.evaluate(el => {
    const data = new DataTransfer();
    data.setData('text/plain', 'text only');
    return el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  })).toBe(true);
  await page.locator('.session-row.active').click();
  await expect(page.getByRole('button', { name: 'Attach images' })).toBeEnabled();
  await input.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(5, 8));
  await pasteImages(input, 'NEW');
  await expect(input).toHaveValue('left NEW right');
  await expect(page.getByAltText('Preview pasted.png')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await showRunningSession(page);
  expect(await pasteImages(input, '')).toBe(true);
  await expect(page.getByRole('alert')).toContainText('after the run');
  await page.getByRole('button', { name: '+ New session' }).click();
  await expect(input).toHaveValue('');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.attachment')).toHaveCount(0);
});

async function dropImages(input: Locator, includeEmpty = false) {
  return input.evaluate((el, { png, includeEmpty }) => {
    const data = new DataTransfer();
    if (includeEmpty) data.items.add(new File([], 'empty.png', { type: 'image/png' }));
    const bytes = Uint8Array.from(atob(png), char => char.charCodeAt(0));
    data.items.add(new File([bytes], 'good.png', { type: 'image/png' }));
    return !el.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
  }, { png: image.buffer.toString('base64'), includeEmpty });
}

for (const source of ['picker', 'drop']) {
  test(source + ' skips empty files while keeping usable images', async ({ page }) => {
    const input = page.getByLabel('Message', { exact: true });
    await input.fill('draft');
    const previews = await trackPreviews(page);
    if (source === 'picker') {
      await page.locator('input[type=file]').setInputFiles([
        { ...image, name: 'empty.png', buffer: Buffer.alloc(0) },
        { ...image, name: 'good.png' },
      ]);
    } else {
      expect(await dropImages(input, true)).toBe(true);
    }
    expect(await previews.jsonValue()).toEqual(['good.png']);
    await expect(page.getByRole('alert')).toContainText('empty');
    await expect(page.getByAltText('Preview good.png')).toBeVisible();
    await expect(input).toHaveValue('draft');
  });
}

test('drop during a run explains how to retry without replacing the draft', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  const prior = await attach(page);
  await showRunningSession(page);
  await input.fill('keep this draft');
  const previews = await trackPreviews(page);
  expect(await dropImages(input)).toBe(true);
  await expect(page.getByRole('alert')).toContainText('after the run');
  expect(await previews.jsonValue()).toEqual([]);
  await expect(prior).toBeVisible();
  await page.locator('.session-row.active').click();
  await expect(page.getByRole('button', { name: 'Attach images' })).toBeEnabled();
  expect(await dropImages(input)).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.locator('.attachment')).toHaveCount(2);
  await expect(input).toHaveValue('keep this draft');
});

test('consecutive drops respect pending attachment capacity', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep this draft');
  let sends = 0;
  page.on('request', request => {
    if (request.method() === 'POST' && request.url().endsWith('/messages')) sends++;
  });
  await input.evaluate((element, png) => {
    const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
    for (const names of [['one', 'two', 'three'], ['four', 'five']]) {
      const data = new DataTransfer();
      for (const name of names) data.items.add(new File([bytes], name + '.png', { type: 'image/png' }));
      element.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
    }
  }, image.buffer.toString('base64'));
  const previews = page.locator('.attachment img');
  await expect(previews).toHaveCount(4, { timeout: 2000 });
  await expect(previews.last()).toHaveAttribute('alt', 'Preview four.png');
  await expect(page.getByText('Maximum four images per message')).toBeVisible();
  await page.getByRole('button', { name: 'Remove two.png' }).click();
  await attach(page);
  await expect(previews).toHaveCount(4);
  await expect(input).toHaveValue('keep this draft');
  expect(sends).toBe(0);
});

test('immediate submit excludes a just removed attachment', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('keep only the second preview');
  await page.locator('input[type=file]').setInputFiles([image, { ...image, name: 'second.png' }]);
  let files: string[] = [];
  await page.route('**/api/sessions/*/messages', route => {
    const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
    files = Array.from(body.matchAll(/filename="([^"]+)"/g), match => match[1]);
    return route.fulfill({ status: 409, json: { detail: 'Fixture rejected' } });
  });
  await page.getByRole('button', { name: 'Remove draft.png', exact: true }).evaluate((button: HTMLButtonElement) => {
    button.click();
    document.querySelector<HTMLFormElement>('form.composer')!.requestSubmit();
  });
  await expect(page.getByRole('alert')).toContainText('Fixture rejected');
  expect(files).toEqual(['second.png']);
  await expect(page.locator('.attachment img')).toHaveCount(1);
  await expect(page.getByAltText('Preview second.png')).toBeVisible();
});

for (const confirmed of [true, false]) {
  test('later preview survives ' + (confirmed ? 'confirmation' : 'rejection'), async ({ page }) => {
    const revoked = await page.evaluateHandle(() => {
      const urls: string[] = [];
      const revoke = URL.revokeObjectURL.bind(URL);
      URL.revokeObjectURL = url => { urls.push(url); revoke(url); };
      return urls;
    });
    const first = await attach(page);
    const original = await first.getAttribute('src');
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    let files: string[] = [];
    await page.route('**/api/sessions/*/messages', async route => {
      const body = route.request().postDataBuffer()?.toString('latin1') ?? '';
      files = Array.from(body.matchAll(/filename="([^"]+)"/g), match => match[1]);
      await held;
      await route.fulfill(confirmed ? { json: { run_id: 'fixture' } } :
        { status: 409, json: { detail: 'Fixture rejected' } });
    });
    const input = page.getByLabel('Message', { exact: true });
    const later = page.locator('.attachment img').last();
    let retained: string | null = null;
    try {
      await input.evaluate((node: HTMLTextAreaElement, png) => {
        node.form!.requestSubmit();
        const data = new DataTransfer();
        const bytes = Uint8Array.from(atob(png), c => c.charCodeAt(0));
        data.items.add(new File([bytes], 'draft.png', { type: 'image/png' }));
        node.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
      }, image.buffer.toString('base64'));
      await expect(page.locator('.attachment img')).toHaveCount(2);
      retained = await later.getAttribute('src');
      expect(retained).not.toBe(original);
      await expect.poll(() => files).toEqual(['draft.png']);
    } finally {
      release();
    }
    await expect(input).toBeEditable();
    await expect(later).toBeVisible({ timeout: 1500 });
    await expect(page.locator('.attachment img')).toHaveCount(confirmed ? 1 : 2);
    await expect(later).toHaveAttribute('src', retained!);
    expect(await revoked.jsonValue()).toEqual(confirmed ? [original] : []);
    await page.getByRole('button', { name: '+ New session' }).click();
    await expect(later).toHaveCount(0);
    expect(await revoked.jsonValue()).toEqual([original, retained]);
  });
}

test('pairing expiry releases unsent URLs before a same-name replacement', async ({ page }) => {
  const input = page.getByLabel('Message', { exact: true });
  await input.fill('session draft');
  const original = await (await attach(page)).getAttribute('src');
  const readable = (url: string) => page.evaluate(async value => {
    const preview = new Image();
    preview.src = value;
    try { await preview.decode(); return true; } catch { return false; }
  }, url);
  expect(await readable(original!)).toBe(true);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/sessions/*/messages', async route => {
    await held;
    await route.fulfill({ json: { run_id: 'fixture' } });
  });
  const settled = page.waitForResponse('**/api/sessions/*/messages');
  let replacement: string | null = null;
  try {
    await page.getByRole('button', { name: 'RUN', exact: true }).click();
    await expect(input).toBeDisabled();
    await page.route('**/api/sessions/*', route => route.fulfill({ status: 401, json: { detail: 'Pair again' } }), { times: 1 });
    await page.locator('.session-row.active').click();
    await expect(page.getByRole('alert')).toContainText('Pairing expired');
    expect(await readable(original!)).toBe(false);
    await rePairFixture(page);
    await expect(page.locator('.attachment')).toHaveCount(0);
    await expect(input).toHaveValue('session draft');
    replacement = await (await attach(page)).getAttribute('src');
  } finally {
    release();
  }
  await (await settled).finished();
  await expect(page.getByAltText('Preview draft.png')).toHaveAttribute('src', replacement!);
  expect(await readable(replacement!)).toBe(true);
});

test('image storage rejection preserves the draft for one explicit retry', async ({page}) => {
  await page.route('**/api/models', route => route.fulfill({json:[{name:'fixture:4b', vision:true}]}));
  await page.reload();
  const input = page.getByLabel('Message', {exact:true});
  await input.fill('retry this image');
  const preview = await attach(page);
  const src = await preview.getAttribute('src');
  const attempts: string[] = [];
  const bodies: Buffer[] = [];
  const message = 'Image storage unavailable. Check local storage and try again.';
  await page.route('**/api/sessions/*/messages', route => {
    const request = route.request();
    if (request.method() !== 'POST') return route.continue();
    attempts.push(request.url());
    bodies.push(request.postDataBuffer()!);
    if (attempts.length === 1) {
      return route.fulfill({status:400, json:{error:{code:'VALIDATION', message, details:{}}}});
    }
    return route.fulfill({json:{run_id:'retry-confirmed'}});
  });
  await input.press('Enter');
  const warning = page.getByRole('alert').filter({hasText:message});
  await expect(warning).toBeVisible();
  await expect(input).toHaveValue('retry this image');
  await expect(preview).toHaveAttribute('src', src!);
  expect(attempts).toHaveLength(1);
  await input.press('Enter');
  await expect(input).toHaveValue('');
  await expect(preview).toHaveCount(0);
  await expect(warning).toHaveCount(0);
  expect(attempts).toEqual([attempts[0], attempts[0]]);
  for (const body of bodies) {
    expect(body.includes(image.buffer)).toBe(true);
    expect(body.includes("retry this image")).toBe(true);
    expect(body.toString("latin1").match(/filename="draft.png"/g)).toHaveLength(1);
  }
});

test('partial image selection identifies the first issue and total skipped', async ({page}) => {
  const picker = page.locator('input[type=file]');
  const created = await trackPreviews(page);
  await picker.setInputFiles([
    image,
    {...image, name:'private.gif', mimeType:'image/gif'},
    {...image, name:'next.png'},
    {...image, name:'empty.png', buffer:Buffer.alloc(0)},
  ]);
  const warning = page.getByRole('alert');
  await expect(warning).toContainText('Skipped 2 files. File 2 of 4. Only PNG');
  await expect(warning).not.toContainText('private.gif');
  expect(await created.jsonValue()).toEqual(['draft.png', 'next.png']);
  await picker.setInputFiles(['third','fourth','extra'].map(name => ({...image, name:name+'.png'})));
  await expect(warning).toContainText('Skipped 1 file. File 3 of 3. Maximum four');
  expect(await created.jsonValue()).toEqual(['draft.png', 'next.png', 'third.png', 'fourth.png']);
});

test('draft image positions follow removals on narrow screens', async ({page}) => {
  await page.setViewportSize({width:360, height:740});
  await page.locator('input[type=file]').setInputFiles(
    ['first', 'second', 'third'].map(name => ({...image, name:name+'.png'})));
  const remove = (name:string) => page.getByRole('button', {name:'Remove '+name+'.png', exact:true});
  await expect(remove('second')).toHaveAccessibleDescription('2 of 3 · 1 KiB');
  const line = page.getByText('2 of 3 · 1 KiB', {exact:true});
  await expect(line).toBeVisible();
  expect(await line.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await remove('second').click();
  await expect(remove('third')).toHaveAccessibleDescription('2 of 2 · 1 KiB');
  await remove('first').click();
  await expect(remove('third')).toHaveAccessibleDescription('1 KiB');
  await expect(page.locator('.attachment')).toHaveCount(1);
});

for (const retry of [false,true]) {
  test('stale model refresh keeps the draft on ' + (retry ? 'retry' : 'send'), async ({page}) => {
    const input = page.getByLabel('Message', {exact:true});
    await input.fill('keep this draft');
    const preview = await attach(page);
    const src = await preview.getAttribute('src');
    const posts: string[] = [];
    await page.route('**/api/sessions/*', async route => {
      const response = await route.fetch();
      await route.fulfill({json:{...await response.json(), model:'alternate:4b'}});
    });
    await page.route('**/api/sessions/*/' + (retry ? 'retry' : 'messages'), route => {
      const request = route.request();
      posts.push(retry ? request.postDataJSON().expected_model :
        request.postDataBuffer()?.toString('latin1').match(/name="expected_model"\r\n\r\n([^\r]+)/)?.[1] ?? '');
      return route.fulfill({status:409, json:{error:{code:'SESSION_CHANGED',message:'Session model changed.'}}});
    });
    if (retry) {
      await page.getByRole('button', {name:'Session tools', exact:true}).click();
      await page.getByRole('button', {name:'Retry last message'}).click();
    } else await input.press('Enter');
    await expect(page.getByLabel('Model', {exact:true})).toHaveValue('alternate:4b');
    await expect(page.getByRole('alert').filter({hasText:'Session model changed'})).toBeVisible();
    await expect(input).toHaveValue('keep this draft');
    await expect(preview).toHaveAttribute('src', src!);
    expect(posts).toEqual(['fixture:4b']);
  });
}
