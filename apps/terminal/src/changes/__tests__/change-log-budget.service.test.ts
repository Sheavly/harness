import { describe, expect, it } from 'vitest';
import { ChangeLog } from '../change-log.service.js';
import { hasText, textChars } from '../edit.utils.js';

/** A change that creates `path` with `lines` lines of two characters each. */
const created = (path: string, lines: number) =>
  ({ kind: 'file_change', path, before: null, after: 'a\n'.repeat(lines) }) as const;

const keptChars = (log: ChangeLog): number =>
  log.edits.reduce((sum, edit) => sum + textChars(edit), 0);

const withText = (log: ChangeLog): number[] =>
  log.edits.filter(hasText).map(({ number }) => number);

describe('ChangeLog text budget', () => {
  it('drops the text of the oldest edits first once the budget is passed', () => {
    const log = new ChangeLog({ maxKeptChars: 10 });

    log.keep(created('a.ts', 3));
    log.keep(created('b.ts', 3));

    expect(withText(log)).toEqual([2]);

    log.keep(created('c.ts', 3));

    expect(withText(log)).toEqual([3]);
  });

  it('keeps every edit, numbered and counted, whatever it dropped', () => {
    const log = new ChangeLog({ maxKeptChars: 10 });

    log.keep(created('a.ts', 3));
    log.keep(created('b.ts', 4));
    log.keep(created('c.ts', 2));

    const summaries = log.edits.map(({ number, path, added }) => [number, path, added]);

    expect(summaries).toEqual([
      [1, 'a.ts', 3],
      [2, 'b.ts', 4],
      [3, 'c.ts', 2],
    ]);
    expect(log.edits.map((edit) => hasText(edit))).toEqual([false, false, true]);
  });

  it('keeps the text of older edits while the total is within the budget', () => {
    const log = new ChangeLog({ maxKeptChars: 12 });

    log.keep(created('a.ts', 3));
    log.keep(created('b.ts', 3));

    expect(withText(log)).toEqual([1, 2]);
    expect(keptChars(log)).toBe(12);
  });

  it('keeps the text of one edit over the budget, and drops all the older text', () => {
    const log = new ChangeLog({ maxKeptChars: 10 });

    log.keep(created('a.ts', 1));
    log.keep(created('b.ts', 1));
    log.keep(created('huge.ts', 50));

    expect(withText(log)).toEqual([3]);
    expect(keptChars(log)).toBe(100);
  });

  it('keeps the total within the budget after every edit, but for a newest edit alone over it', () => {
    const budget = 20;
    const log = new ChangeLog({ maxKeptChars: budget });

    for (const lines of [2, 3, 4, 1, 6, 2, 12, 1, 5]) {
      const edit = log.keep(created(`f${lines}.ts`, lines));

      expect(edit && hasText(edit)).toBe(true);
      expect(withText(log).at(-1)).toBe(log.edits.length);
      expect(keptChars(log) <= budget || withText(log).length === 1).toBe(true);
    }
  });

  it('counts a created or deleted file by its text, null as none', () => {
    const log = new ChangeLog({ maxKeptChars: 10 });

    log.keep(created('a.ts', 2));
    log.keep({ kind: 'file_change', path: 'b.ts', before: 'a\nb\n', after: null });
    log.keep({ kind: 'file_change', path: 'c.ts', before: null, after: '' });

    expect(log.edits.map(textChars)).toEqual([4, 4, 0]);
    expect(withText(log)).toEqual([1, 2, 3]);

    log.keep({ kind: 'file_change', path: 'd.ts', before: 'a\n', after: 'b\nc\n' });

    expect(withText(log)).toEqual([2, 3, 4]);
    expect(keptChars(log)).toBe(10);
  });

  it('still keeps a created or deleted file, and not a change of no line', () => {
    const log = new ChangeLog({ maxKeptChars: 4 });

    const unchanged = log.keep({ kind: 'file_change', path: 'a.ts', before: 'a\n', after: 'a\n' });
    const empty = log.keep({ kind: 'file_change', path: 'e.ts', before: null, after: '' });
    const removed = log.keep({ kind: 'file_change', path: 'e.ts', before: '', after: null });

    expect([unchanged, empty?.number, removed?.number]).toEqual([undefined, 1, 2]);
  });

  it('remembers that a dropped edit created or deleted its file', () => {
    const log = new ChangeLog({ maxKeptChars: 1 });

    log.keep(created('new.ts', 1));
    log.keep({ kind: 'file_change', path: 'old.ts', before: 'a\n', after: null });
    log.keep(created('last.ts', 1));

    expect(log.edits.map((edit) => !hasText(edit) && [edit.created, edit.deleted])).toEqual([
      [true, false],
      [false, true],
      false,
    ]);
  });
});
