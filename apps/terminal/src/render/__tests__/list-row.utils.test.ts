import { stripVTControlCharacters } from 'node:util';
import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { listRow, squeezeToLine } from '../list-row.utils.js';

const plain = (text: string) => stripVTControlCharacters(text);

const lead = '  #12  ';
const tail = ' · 345 lines';

describe('squeezeToLine', () => {
  it('makes a line break one space and every other white space, a tab too, a space', () => {
    expect(squeezeToLine('a\tb\n\n  c\r\nd\u00a0\te')).toBe('a b c d  e');
    expect(squeezeToLine('Run it  $ x')).toBe('Run it  $ x');
  });

  it('escapes controls, and passes a lone surrogate through', () => {
    expect(squeezeToLine('x\u001b[2Jy')).toBe('x\\u001b[2Jy');
    expect(squeezeToLine('a\ud800b')).toBe('a\ud800b');
  });
});

describe('listRow', () => {
  const bodies = [
    'title',
    '中文标题'.repeat(20),
    '😀 emoji 😀'.repeat(8),
    'a\tb\tc'.repeat(30),
    'x\ud800y'.repeat(30),
    '',
  ];

  it('is never wider than the width, at widths 1 to 120', () => {
    for (const body of bodies) {
      for (let columns = 1; columns <= 120; columns += 1) {
        for (const parts of [
          { lead, body },
          { lead, body, tail },
        ]) {
          const text = listRow({ ...parts, columns });

          expect(visibleWidth(text)).toBeLessThanOrEqual(columns);
          expect(text).not.toContain('\n');
        }
      }
    }
  });

  it('keeps the whole entry when it fits, with the tail after the cut body', () => {
    expect(listRow({ lead, body: 'build', tail, columns: 60 })).toBe(`${lead}build${tail}`);
    expect(plain(listRow({ lead, body: 'b'.repeat(80), tail, columns: 40 }))).toBe(
      `${lead}${'b'.repeat(40 - lead.length - tail.length - 1)}…${tail}`,
    );
  });

  it('cuts the lead before the number, then the number, and the tail last', () => {
    const at = (columns: number) => plain(listRow({ lead, body: 'build', tail, columns }));

    expect(at(19)).toBe(`#12 bu…${tail}`);
    expect(at(17)).toBe(`#12 …${tail}`);
    expect(at(15)).toBe(`#1…${tail}`);
    expect(at(12)).toBe(tail);
    expect(at(8).endsWith('…')).toBe(true);
  });

  it('is a single ellipsis below 4 columns', () => {
    for (const columns of [1, 2, 3]) {
      expect(listRow({ lead, body: 'build', tail, columns })).toBe('…');
    }
  });

  it('makes a tab in the body one space, so the row is as wide as it measures', () => {
    expect(listRow({ lead: '  ', body: 'a\tb\n c', columns: 40 })).toBe('  a b  c');
  });
});
