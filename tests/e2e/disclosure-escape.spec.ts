import {test, expect} from './helpers';

for (const name of ['Terminal / Chat', 'Session tools']) {
  test('Escape closes ' + name + ' immediately on expansion', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    const trigger = page.getByRole('button', {name, exact: true});
    await trigger.evaluate(button => {
      const observer = new MutationObserver(() => {
        if (button.getAttribute('aria-expanded') !== 'true') return;
        observer.disconnect();
        button.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
        button.setAttribute('data-escape-sent', 'true');
      });
      observer.observe(button, {attributes: true, attributeFilter: ['aria-expanded']});
    });
    await trigger.press('Enter');
    await expect(trigger).toHaveAttribute('data-escape-sent', 'true');
    await expect(trigger).toHaveAttribute('aria-expanded', 'false', {timeout: 2000});
    await expect(trigger).toBeFocused();
  });
}
