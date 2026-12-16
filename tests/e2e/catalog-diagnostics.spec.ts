import {test, expect} from './helpers';

for (const tools of [{message: '   '}, {}]) {
test('malformed cached diagnostics do not disrupt the terminal or mislabel model status ' + ('message' in tools ? 'blank' : 'missing'), async ({page}) => {
  await page.route('**/api/models', async route => {
    const response = await route.fetch();
    const rows = await response.json();
    const diagnostics = {
      vision: {message: {toString: null}},
      tools,
      structured: {message: 'Fixture unavailable'},
    };
    await route.fulfill({json: rows.map((row: object) => ({
      ...row, vision: false, tools: false, structured: false,
      vision_advertised: true, tools_advertised: true, probes: {diagnostics},
    }))});
  });
  await page.reload();
  const input = page.getByLabel('Message', {exact: true});
  await input.fill('keep this draft');
  await page.getByRole('button', {name: 'Terminal / Chat', exact: true}).click();
  await expect(page.locator('.scope-strip')).toContainText(
    'Vision result unavailable · Tools result unavailable · Structured output probe failed: Fixture unavailable');
  await expect(input).toHaveValue('keep this draft');
});
}
