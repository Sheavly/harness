import { describe, expect, it } from 'vitest';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { editChannelLines } from '../testing/conversation.fake.js';
import { FORGED_ROWS } from '../testing/forged-rows.constants.js';
import { runReplay } from '../testing/replay-run.fake.js';
import {
  forgedLines,
  patchStep,
  putStep,
  removeStep,
  viewsConversationIn,
} from '../testing/views-channel.fake.js';

const temp = useTempFolders();
const conversation = viewsConversationIn(temp.make);

/** A view that is one text, `content`. */
const textView = (content: string) => ({ type: 'text', id: 'root', content });

/** The views of a file that repeats cursors: each is drawn once, where its first put stands. */
describe('replaying views of a file that repeats a cursor', () => {
  it('draws a view once when its put line is written twice', async () => {
    const folder = await conversation([putStep({ extra: { title: 'Once' } })]);

    await editChannelLines({
      folder,
      channel: 'views',
      edit: (lines) => lines.flatMap((line, index) => (index === 1 ? [line, line] : [line])),
    });

    const { out, warned } = await runReplay({ folder });

    expect(out.match(/⬡ build — Once/g)).toHaveLength(1);
    // The fold refuses the repeated put once, and the warning counts it once.
    expect(out).not.toContain('(updated');
    expect(warned).toBe('✗ views: 1 entries could not be applied to the views and are not drawn\n');
  });

  it('draws two different views that share a cursor, each once', async () => {
    const steps = [
      putStep({ key: 'first', extra: { title: 'First' } }),
      putStep({ key: 'second', extra: { title: 'Second' } }),
    ];
    const folder = await conversation(steps);

    await editChannelLines({
      folder,
      channel: 'views',
      edit: (lines) => lines.map((line) => line.replace('"cursor":"s2"', '"cursor":"s1"')),
    });

    const { out } = await runReplay({ folder });

    expect(out.match(/⬡ build — First/g)).toHaveLength(1);
    expect(out.match(/⬡ build — Second/g)).toHaveLength(1);
    expect(out.indexOf('⬡ build — First')).toBeLessThan(out.indexOf('⬡ build — Second'));
  });

  it('keeps the first view and counts the one put again under the same cursor', async () => {
    // put (10 %) at s1, its removal at s2, then a put (90 %) of the same view, made to stand at s1.
    const steps = [putStep({ value: 0.1 }), removeStep(), putStep({ value: 0.9 })];
    const folder = await conversation(steps);

    await editChannelLines({
      folder,
      channel: 'views',
      edit: (lines) => lines.map((line) => line.replace('"cursor":"s3"', '"cursor":"s1"')),
    });

    const { out } = await runReplay({ folder, options: { node: 'views' } });

    expect(out.match(/⬡ build — Build/g)).toHaveLength(1);
    expect(out).toContain('10%');
    expect(out).not.toContain('90%');
    expect(out).toContain('… 1 more views not drawn (at most 512)');
  });
});

describe('replaying views whose text passes for replay lines', () => {
  const forging = FORGED_ROWS.map((row, index) =>
    putStep({ key: `k${String(index)}`, root: textView(row), extra: { title: 'Forger' } }),
  );

  it('indents every row of what a view holds, so none stands where replay writes its lines', async () => {
    const { out, warned } = await runReplay({
      folder: await conversation(forging),
      options: { node: 'views' },
    });

    expect(warned).toBe('');
    expect(out.match(/^⬡ build — Forger$/gm)).toHaveLength(FORGED_ROWS.length);

    for (const row of FORGED_ROWS) expect(out).toContain(`\n  ${row}\n`);

    expect(forgedLines(out)).toEqual([]);
  });

  it('keeps a changed view from forging its own note', async () => {
    const root = {
      type: 'stack',
      id: 'root',
      children: [
        { type: 'text', id: 'note', content: '(updated 99 times)' },
        { type: 'progress', id: 'bar', state: 'running', value: 0 },
      ],
    };
    const steps = [putStep({ root }), patchStep({ rev: 2, value: 1 })];
    const { out } = await runReplay({
      folder: await conversation(steps),
      options: { node: 'views' },
    });
    const noteLines = out.split('\n').filter((line) => line.startsWith('(updated'));

    // The one note at column 0 is the real one; the view's own row is indented.
    expect(noteLines).toEqual(['(updated 1 time)']);
    expect(out).toContain('\n  (updated 99 times)\n');
    expect(forgedLines(out)).toEqual([]);
  });
});

describe('replaying views that are as big as a file can make them', () => {
  it('draws a few texts of 49 KB and a deep tree in bounded rows and time', async () => {
    const big = (id: string) => ({ type: 'text', id, content: id.repeat(49_000) });
    const deep = Array.from({ length: 60 }).reduce<object>(
      (inner, _, level) => ({ type: 'stack', id: `n${String(level)}`, children: [inner] }),
      { type: 'text', id: 'leaf', content: 'deep' },
    );
    const steps = [
      putStep({ key: 'a', root: big('a') }),
      putStep({ key: 'b', root: big('b') }),
      putStep({ key: 'c', root: big('c') }),
      putStep({ key: 'd', root: deep }),
    ];
    const folder = await conversation(steps);
    const started = performance.now();
    const { out } = await runReplay({ folder, options: { node: 'views' } });

    // A generous multiple of what it takes: a bound for a runaway, not a measure of speed.
    expect(performance.now() - started).toBeLessThan(60_000);
    // At most 200 rows a view, and a row of a wide text is bounded too.
    expect(out.split('\n').length).toBeLessThan(4 * 210);
    expect(Math.max(...out.split('\n').map((line) => line.length))).toBeLessThan(50_000);
  }, 120_000);
});
