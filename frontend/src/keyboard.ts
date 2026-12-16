// One press should dismiss only one layer. Escape may belong to an input method or a nested control.
export function isDismissKey(event: KeyboardEvent) {
  return event.key === 'Escape' && !event.repeat && !event.isComposing && !event.defaultPrevented;
}
