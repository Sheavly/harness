import {
  EDIT_SHORTCUT_KEYS,
  HOLDABLE_MODIFIER,
  KEY_MODIFIERS,
  MAX_KEY_LENGTH,
  NAMED_KEYS,
  PLAIN_KEY,
} from './browser-tools.constants.js';

/**
 * Whether a key or a chord may be pressed on a page: written as the library writes it (`Tab`,
 * `Shift+Tab`, `Control+a`). Only an allow-list is let through, because a key press can reach the
 * browser's own shortcuts (a new window, developer tools, print, save, open a file, downloads,
 * history, the address bar, a reload) and the system clipboard. So: a named key or one letter or
 * digit alone or with Shift; with Control or Meta only select all, undo and redo; never with Alt
 * (the menus and history of a browser); no key that is not named here (function keys, the
 * platform keys), no modifier twice, no modifier alone.
 */
/** Whether a key may be held down: one named key, one letter or digit, or Shift. Never Control, Meta or Alt. */
export function mayHoldKey(key: string): boolean {
  return key === HOLDABLE_MODIFIER || NAMED_KEYS.includes(key) || PLAIN_KEY.test(key);
}

export function mayPressKey(key: string): boolean {
  if (key.length === 0 || key.length > MAX_KEY_LENGTH) {
    return false;
  }

  const parts = key.split('+');
  const main = parts.pop() ?? '';
  const modifiers = parts;

  if (!NAMED_KEYS.includes(main) && !PLAIN_KEY.test(main)) {
    return false;
  }

  if (
    new Set(modifiers).size !== modifiers.length ||
    modifiers.some((each) => !KEY_MODIFIERS.includes(each))
  ) {
    return false;
  }

  if (modifiers.includes('Alt')) {
    return false;
  }

  if (modifiers.includes('Control') || modifiers.includes('Meta')) {
    return EDIT_SHORTCUT_KEYS.includes(main);
  }

  return true;
}
