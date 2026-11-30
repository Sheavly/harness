import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ChangeLog } from '../change-log.service.js';
import { changesText, collapsedChange } from '../changes-text.utils.js';

const NOT_KEPT = '    text no longer kept';

/** Three edits with room for the text of only the newest: #1 and #2 of a.ts lose theirs. */
function overBudget(): ChangeLog {
  const log = new ChangeLog({ maxKeptChars: 12 });
  const edits = [
    { path: 'src/a.ts', before: 'one\ntwo\n', after: 'one\nTWO\n' },
    { path: 'src/b.ts', before: null, after: 'x\ny\n' },
    { path: 'src/a.ts', before: 'one\nTWO\n', after: 'ONE\nTWO\n' },
  ];

  for (const edit of edits) log.keep({ kind: 'file_change', ...edit });

  return log;
}

const show = (target?: string, log = overBudget()): string =>
  stripVTControlCharacters(changesText({ edits: log.edits, target, columns: 60 }));

describe('changesText with dropped text', () => {
  it('draws a dropped change as its header and one line saying its text is gone', () => {
    expect(show('1')).toBe(['▾ src/a.ts · #1 +1 −1', NOT_KEPT].join('\n'));
  });

  it('draws a change that kept its text exactly as before', () => {
    expect(show('3')).toBe(
      ['▾ src/a.ts · #3 +1 −1', '    1 - one', '    1 + ONE', '    2   TWO'].join('\n'),
    );
  });

  it('lists every file with the same changes and numbers as before', () => {
    expect(show()).toBe(
      [
        'File changes in this chat: 2 files, 3 edits, +4 −2',
        '  src/a.ts  +2 −2  #1 #3',
        '  src/b.ts  +2 −0  #2  new',
        '/changes <file> or /changes #<n> shows a diff; /changes all shows every file.',
      ].join('\n'),
    );
  });

  it('says a file whose first change lost its text has no total to show', () => {
    expect(show('src/a.ts')).toBe(['▾ src/a.ts · #1 #3 +2 −2', NOT_KEPT].join('\n'));
    expect(show('b.ts')).toBe(['▾ src/b.ts · #2 +2 −0', NOT_KEPT].join('\n'));
  });

  it('keeps the collapsed line of a dropped change, new or deleted marks included', () => {
    const [dropped] = overBudget().edits;
    const log = new ChangeLog({ maxKeptChars: 1 });

    log.keep({ kind: 'file_change', path: 'gone.ts', before: 'a\nb\n', after: null });
    log.keep({ kind: 'file_change', path: 'x.ts', before: null, after: 'x\n' });

    const [gone] = log.edits;

    expect(dropped && stripVTControlCharacters(collapsedChange({ edit: dropped }))).toBe(
      '    ▸ +1 −1 · /changes 1\n',
    );
    expect(gone && stripVTControlCharacters(collapsedChange({ edit: gone }))).toBe(
      '    ▸ +0 −2 · deleted · /changes 1\n',
    );
    expect(show(undefined, log)).toContain('  gone.ts  +0 −2  #1  deleted');
    expect(show(undefined, log)).toContain('  x.ts     +1 −0  #2  new');
  });
});
