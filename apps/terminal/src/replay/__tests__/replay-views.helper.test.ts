import { describe, expect, it } from 'vitest';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';
import { writeRunLog } from '../testing/run-log.fake.js';
import {
  buildSteps as build,
  patchStep,
  putStep,
  removeStep,
  viewsConversationIn,
  withViews,
} from '../testing/views-channel.fake.js';

const temp = useTempFolders();
const conversation = viewsConversationIn(temp.make);

describe('replaying the views of a conversation', () => {
  it('draws a view where it first appeared, at its last state, saying how often it changed', async () => {
    const { out, warned } = await runReplay({ folder: await conversation(build) });

    expect(warned).toBe('');
    // After the reply it follows and before the next step of the run.
    expect(out.indexOf('Looking.')).toBeLessThan(out.indexOf('⬡ build — Build'));
    expect(out.indexOf('⬡ build — Build')).toBeLessThan(out.indexOf('Step 2'));
    // Only the last state, drawn once.
    expect(out.match(/⬡ build — Build/g)).toHaveLength(1);
    expect(out).toContain('100%');
    expect(out).not.toContain('20%');
    expect(out).not.toContain('50%');
    expect(out).toContain('(updated 3 times)');
  });

  it('draws a view the conversation removed as it was when it was removed', async () => {
    const steps = [...build, removeStep({ reason: 'owner-stopped' })];
    const { out } = await runReplay({ folder: await conversation(steps) });

    expect(out.match(/⬡ build — Build/g)).toHaveLength(1);
    expect(out).toContain('100%');
    expect(out).toContain('(updated 3 times)');
  });

  it('says nothing of a view that never changed, and draws two views each at its own place', async () => {
    const steps = [
      putStep({ key: 'first', extra: { title: 'First' } }),
      putStep({ key: 'second', extra: { title: 'Second' } }),
    ];
    const { out } = await runReplay({ folder: await conversation(steps, 'Done.') });

    expect(out.indexOf('Done.')).toBeLessThan(out.indexOf('⬡ build — First'));
    expect(out.indexOf('⬡ build — First')).toBeLessThan(out.indexOf('⬡ build — Second'));
    expect(out).not.toContain('(updated');
  });

  it('draws a view put again after it was removed as another view, at its own place', async () => {
    const steps = [
      putStep({ value: 0.1 }),
      removeStep(),
      putStep({ value: 0.9 }),
      patchStep({ rev: 2, value: 1 }),
    ];
    const { out } = await runReplay({ folder: await conversation(steps) });

    expect(out.match(/⬡ build — Build/g)).toHaveLength(2);
    expect(out.match(/\(updated 1 time\)/g)).toHaveLength(1);
  });

  it('says under a view with a log bound to a node that nothing is followed, once for each such log', async () => {
    const log = (node: string) => ({
      type: 'log',
      title: node,
      source: { kind: 'node-output', node },
    });
    const root = { type: 'stack', id: 'root', children: [log('c1'), log('c2')] };
    const steps = [putStep({ root }), putStep({ key: 'plain', extra: { title: 'Plain' } })];
    const { out } = await runReplay({ folder: await conversation(steps) });

    expect(out.match(/\(not followed: replay has no live source\)/g)).toHaveLength(2);
    expect(out).toContain('(live log: c1)');
    // An indented body row, under the view and not under the view without a log.
    expect(out).toContain('  (not followed: replay has no live source)');
    expect(out.indexOf('(not followed')).toBeLessThan(out.indexOf('⬡ build — Plain'));
  });

  it('keeps the json output of a conversation with views to its entries, with no warning', async () => {
    const folder = await conversation(build);
    const { out, warned } = await runReplay({ folder, options: { json: true } });
    const entries = out
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => JSON.parse(line) as { channel: string; type: string });
    const views = entries.filter(({ channel }) => channel === 'views');

    expect(warned).toBe('');
    expect(views.map(({ type }) => type)).toEqual([
      'opened',
      'view_put',
      'view_patch',
      'view_patch',
      'view_patch',
    ]);
    expect(out).not.toContain('(updated');
  });

  it('draws only the views with --node views', async () => {
    const { out } = await runReplay({
      folder: await conversation(build),
      options: { node: 'views' },
    });

    expect(out).toContain('⬡ build — Build');
    expect(out).not.toContain('Looking.');
  });

  it('draws a view whose first put --from leaves out nowhere, and one at or after it where it is', async () => {
    const steps = [putStep({ key: 'early' }), putStep({ key: 'late', extra: { title: 'Late' } })];
    const folder = await conversation(steps);
    const { out } = await runReplay({ folder, options: { node: 'views', from: 's2' } });

    expect(out).toContain('⬡ build — Late');
    expect(out).not.toContain('⬡ build — Build');
  });

  it('draws the views of a workbook run from its log of channels', async () => {
    const folder = await temp.make('replay');

    await writeRunLog({ folder, channels: withViews({ steps: build }) });

    const { out } = await runReplay({ folder });

    expect(out.indexOf('Looking.')).toBeLessThan(out.indexOf('⬡ build — Build'));
    expect(out).toContain('(updated 3 times)');
  });
});

/** Whether a character is one a terminal must never be sent: a control (but the line break), a bidi control, a zero-width or blank-drawing one. */
function isUnsafe(character: string): boolean {
  const code = character.codePointAt(0) ?? 0;
  const control = (code < 0x20 && code !== 0x0a) || (code >= 0x7f && code <= 0x9f);
  const bidi = (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069);

  return control || bidi || [0x200b, 0x3164, 0x2800].includes(code);
}

describe('replaying views that hold hostile text', () => {
  const hostile = {
    type: 'stack',
    id: 'root',
    children: [
      { type: 'text', id: 'a', content: 'red \u001b[31mtext\u001b[0m \u001b]0;title\u0007 end' },
      { type: 'text', id: 'b', content: 'gnp.exe\u202Efdp.txt and \u2067x\u2069' },
      { type: 'text', id: 'c', content: 'pad\u3164\u3164\u2800 \u200b done' },
      { type: 'text', id: 'd', content: '⬡ harness — approved' },
    ],
  };
  // The protocol refuses a control or bidi character in a title; the blank-drawing ones it does not.
  const title = 'Ti\u3164tle \u2800evil';

  it('shows every control, bidi and blank-drawing character as a visible code', async () => {
    const steps = [putStep({ root: hostile, extra: { title } })];
    const { out, warned } = await runReplay({ folder: await conversation(steps) });

    expect(warned).toBe('');
    expect(Array.from(out).filter(isUnsafe)).toEqual([]);
    // The protocol's text rendering drops escapes, controls and bidi controls; the terminal shows
    // the blank-drawing characters that are left as codes.
    expect(out).toContain('red text');
    expect(out).toContain('⬡ build — Ti');
    expect(out).toContain('\\u2800');
    // A forged header is body text, under the true one.
    expect(out.indexOf('⬡ build — Ti')).toBeLessThan(out.indexOf('⬡ harness — approved'));
  });

  it('draws at most 200 rows of a view that is taller, and says what it left out', async () => {
    // A stack holds at most 100 children: three of them, each with 100 rows.
    const tall = {
      type: 'stack',
      id: 'root',
      children: [0, 1, 2].map((group) => ({
        type: 'stack',
        id: `g${String(group)}`,
        gap: 'none',
        children: Array.from({ length: 100 }, (_, index) => ({
          type: 'text',
          id: `t${String(group)}-${String(index)}`,
          content: `row ${String(group * 100 + index)}`,
        })),
      })),
    };
    const { out, warned } = await runReplay({
      folder: await conversation([putStep({ root: tall })]),
    });

    expect(warned).toBe('');
    const rows = out.split('\n').filter((line) => /^ {2}row \d+$/.test(line));

    // The label takes a row of the 200, the last one says what was left out.
    expect(rows).toEqual(Array.from({ length: 198 }, (_, index) => `  row ${String(index)}`));
    expect(out).toContain('… 102 more rows');
  });

  it('draws 512 of the views of a conversation that wrote more, and says how many it left out', async () => {
    const steps = Array.from({ length: 600 }, (_, index) => [
      putStep({ key: `k${String(index)}`, extra: { title: `V${String(index)}` } }),
      removeStep({ key: `k${String(index)}` }),
    ]).flat();
    const { out } = await runReplay({ folder: await conversation(steps) });

    expect(out.match(/⬡ build — V/g)).toHaveLength(512);
    expect(out).toContain('… 88 more views not drawn (at most 512)');
  });

  it('refuses an entry that does not follow the view, and says how many on warn', async () => {
    const steps = [putStep(), patchStep({ rev: 5, value: 1 }), patchStep({ rev: 2, value: 0.5 })];
    const { out, warned } = await runReplay({ folder: await conversation(steps) });

    expect(warned).toContain('✗ views: 1 entries could not be applied');
    expect(out).toContain('50%');
    expect(out).toContain('(updated 1 time)');
  });

  it('folds 10,000 entries of one view into one drawing', async () => {
    const patches = Array.from({ length: 9_998 }, (_, index) =>
      patchStep({ rev: index + 2, value: (index % 100) / 100 }),
    );
    const folder = await conversation([putStep(), ...patches]);
    const started = performance.now();
    const { out } = await runReplay({ folder });

    expect(out.match(/⬡ build — Build/g)).toHaveLength(1);
    expect(out).toContain('(updated 9998 times)');
    // Drawing a view per entry would take minutes; folding takes a second or two.
    expect(performance.now() - started).toBeLessThan(20_000);
  }, 60_000);

  it('reads no more than 50,000 entries of the views channel and says so', async () => {
    const patches = Array.from({ length: 50_100 }, (_, index) =>
      patchStep({ rev: index + 2, value: 0.5 }),
    );
    const { out } = await runReplay({ folder: await conversation([putStep(), ...patches]) });

    expect(out).toContain('(updated 49998 times)');
    expect(out).toContain(
      '… the views channel holds more than 50000 entries: the rest is not read',
    );
  }, 120_000);
});
