import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { cutLine, terminalBlock, terminalLine, terminalRows } from '../safe-lines.utils.js';
import { widthClassOf } from '../width-class.utils.js';

describe('widthClassOf', () => {
  it.each([
    [1, 'narrow'],
    [59, 'narrow'],
    [60, 'medium'],
    [119, 'medium'],
    [120, 'wide'],
    [300, 'wide'],
  ] as const)('is %i columns → %s', (columns, widthClass) => {
    expect(widthClassOf(columns)).toBe(widthClass);
  });
});

describe('the safe-line helpers', () => {
  it('shows a lone surrogate, which plainTerminalText leaves, as a visible mark', () => {
    expect(terminalBlock('a\uD800b\uDC00c')).toBe('a\uFFFDb\uFFFDc');
    expect(terminalBlock('😀')).toBe('😀');
  });

  it('keeps line breaks in a block and makes a line of them', () => {
    expect(terminalBlock('a\nb\tc')).toBe('a\nb\tc');
    expect(terminalLine('  a\n\n b\t\tc ')).toBe('a b c');
  });

  it('turns tabs into spaces and splits rows', () => {
    expect(terminalRows('a\tb\r\nc')).toEqual(['a    b', 'c']);
  });

  it('cuts a line with … to the columns, wide characters counted by cells', () => {
    expect(cutLine({ text: 'abcdefghij', columns: 5 })).toBe('abcd…');
    expect(visibleWidth(cutLine({ text: '日本語日本語', columns: 7 }))).toBeLessThanOrEqual(7);
    expect(cutLine({ text: 'short', columns: 20 })).toBe('short');
  });
});
