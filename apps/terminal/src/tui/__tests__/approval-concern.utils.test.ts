import { describe, expect, it } from 'vitest';
import { concernRows } from '../approval-concern.utils.js';

const texts = (params: { command: string; argument: string }) =>
  concernRows({ ...params, reason: 'is new' }).map(({ text }) => text);

describe('concernRows', () => {
  it('is the reason alone for a plain command that the argument repeats', () => {
    expect(concernRows({ command: 'git push', argument: 'git push', reason: 'is new' })).toEqual([
      { indent: 2, text: 'is new' },
    ]);
    expect(texts({ command: 'ls -la src', argument: 'ls -la src' })).toEqual(['is new']);
  });

  it.each([
    ['rm "a b"', 'rm a b'],
    ['rm a  b', 'rm a b'],
    ['rm "-rf" /', 'rm -rf /'],
    [`'ls' -la`, 'ls -la'],
    ['r""m x', 'rm x'],
    ['rm "/ "', 'rm / '],
    ['rm a" "b', 'rm a b'],
    ['ls\\ -la', 'ls -la'],
    ['ls\t-la', 'ls -la'],
    ['ls  -la', 'ls -la'],
    [' ls -la', 'ls -la'],
    ['echo $HOME', 'echo $HOME'],
    ['echo `id`', 'echo `id`'],
    ['ls *', 'ls *'],
    ['ls ~', 'ls ~'],
    ['ls a#b', 'ls a#b'],
    ['ls =x', 'ls =x'],
    ['ls a=b ?', 'ls a=b ?'],
    ['ls [a]', 'ls [a]'],
    ['ls {a,b}', 'ls {a,b}'],
    ['echo $(id)', 'echo $(id)'],
    ['ls > out', 'ls > out'],
  ])('shows what %j runs as, since its words can differ from the line', (command, argument) => {
    expect(texts({ command, argument })[0]).toBe(`runs as: ${argument}`);
  });

  it('shows a step of a chain and its operators as what it runs as', () => {
    expect(texts({ command: 'a ; b | c', argument: 'b' })).toEqual(['runs as: b', 'is new']);
    expect(texts({ command: 'a && b', argument: 'b' })).toEqual(['runs as: b', 'is new']);
  });

  it('shows a folder concern as before: its argument, a colon and the reason, no label', () => {
    const rows = concernRows({
      command: 'ls',
      argument: 'run in /x',
      reason: 'is outside the workspace root',
    });

    expect(rows).toEqual([{ indent: 2, text: 'run in /x: is outside the workspace root' }]);
  });

  it('keeps escaping and one row each for control characters, bidi and a 10 KB command', () => {
    const long = `echo ${'a'.repeat(10_000)}`;

    expect(texts({ command: `echo "a\u202eb"`, argument: 'echo a\u202eb' })[0]).toBe(
      'runs as: echo a\\u202eb',
    );
    expect(texts({ command: 'echo "x\u001b[2Jy"', argument: 'echo x\u001b[2Jy' })[0]).toBe(
      'runs as: echo x\\u001b[2Jy',
    );
    expect(texts({ command: long, argument: long })).toEqual(['is new']);
    expect(texts({ command: `${long}  x`, argument: `${long} x` })[0]).toBe(`runs as: ${long} x`);
  });

  it('says what it runs as, then the reason, one indent deeper', () => {
    expect(concernRows({ command: 'a && b', argument: 'b', reason: 'is new' })).toEqual([
      { indent: 2, text: 'runs as: b' },
      { indent: 4, text: 'is new' },
    ]);
  });

  it('shows controls and backslashes of any other concern as visible escapes', () => {
    const rows = concernRows({ command: 'x', argument: 'a\u001b[2J\\', reason: 'r\u202e' });

    expect(rows.map(({ text }) => text)).toEqual(['a\\u001b[2J\\\\: r\\u202e']);
  });
});
