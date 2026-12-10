import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { ANCHOR_LABEL_MAX_CELLS } from '../anchor-label.constants.js';
import { anchorLabel } from '../anchor-label.utils.js';

describe('anchorLabel', () => {
  it('names the card after the mark', () => {
    expect(anchorLabel({ title: 'sub-agent "worker"', columns: 80 })).toBe('↳ sub-agent "worker"');
  });

  it('has none for a title that says nothing', () => {
    expect(anchorLabel({ title: '', columns: 80 })).toBeUndefined();
    expect(anchorLabel({ title: ' \n\t ', columns: 80 })).toBeUndefined();
  });

  it('is one line whatever the title holds', () => {
    expect(anchorLabel({ title: 'one\ntwo\r\nthree', columns: 80 })).toBe('↳ one two three');
  });

  it('shows control, escape and bidi characters as codes', () => {
    const label = anchorLabel({ title: 'a\u001b[2Kb\u202Ec\u200Bd\u009b', columns: 80 }) ?? '';

    for (const raw of ['\u001b', '\u202E', '\u200B', '\u009b']) {
      expect(label.includes(raw)).toBe(false);
    }

    expect(label.startsWith('↳ a')).toBe(true);
    expect(label).toContain('\\u001b');
  });

  it('is cut with a mark to the cells of the screen when the screen is narrow', () => {
    const label = anchorLabel({ title: 'x'.repeat(100), columns: 20 }) ?? '';

    expect(visibleWidth(label)).toBe(20);
    expect(label.endsWith('…')).toBe(true);
  });

  it('is cut to its own cap on a wide screen', () => {
    const label = anchorLabel({ title: 'x'.repeat(500), columns: 300 }) ?? '';

    expect(visibleWidth(label)).toBe(ANCHOR_LABEL_MAX_CELLS);
    expect(label.endsWith('…')).toBe(true);
  });
});
