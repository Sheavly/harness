import { describe, expect, it } from 'vitest';
import { FOOTER_MIN_VIEW_ROWS } from '../view-placer.constants.js';
import { footerViewRows } from '../view-placer.utils.js';

describe('footerViewRows', () => {
  it('gives a third of the screen', () => {
    expect(footerViewRows(60)).toBe(20);
    expect(footerViewRows(40)).toBe(13);
  });

  it('never gives fewer than the least, however short the screen', () => {
    expect(footerViewRows(24)).toBe(8);
    expect(footerViewRows(6)).toBe(FOOTER_MIN_VIEW_ROWS);
    expect(footerViewRows(0)).toBe(FOOTER_MIN_VIEW_ROWS);
  });
});
