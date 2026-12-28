import { describe, expect, it } from 'vitest';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { writeConversation } from '../testing/conversation.fake.js';
import { FORGED_ROWS } from '../testing/forged-rows.constants.js';
import { PLAIN_REPLAY_LINES } from '../testing/plain-replay.constants.js';
import { runReplay } from '../testing/replay-run.fake.js';
import { writeRunLog } from '../testing/run-log.fake.js';
import {
  buildSteps,
  forgedLines,
  patchStep,
  putStep,
  removeStep,
  viewsConversationIn,
  withViews,
} from '../testing/views-channel.fake.js';

const temp = useTempFolders();
const conversation = viewsConversationIn(temp.make);

/** The build, then its removal. */
const build = [...buildSteps, removeStep({ reason: 'owner-stopped' })];

describe('replaying the changes of views with --step', () => {
  it('draws each state of a view where its entry was written, in order, labelled by its entry', async () => {
    const { out, warned } = await runReplay({
      folder: await conversation(build),
      options: { step: true },
    });
    const at = (text: string) => out.indexOf(text);

    expect(warned).toBe('');
    expect(out).toContain('— s1 put (rev 1)');
    expect(out).toContain('— s2 patch (rev 2)');
    expect(out).toContain('— s3 patch (rev 3)');
    expect(out).toContain('— s4 patch (rev 4)');
    expect(out).toContain('— s5 removed (owner-stopped) · ⬡ build — Build');

    // Every intermediate state, in the order written, after the reply they follow.
    const states = ['20%', '50%', '80%', '100%'].map(at);

    expect(at('Looking.')).toBeLessThan(states[0] ?? -1);
    expect(states).toEqual(states.toSorted((a, b) => a - b));
    expect(Math.min(...states)).toBeGreaterThan(-1);
    expect(at('— s5 removed')).toBeGreaterThan(states[3] ?? Infinity);
    expect(at('— s5 removed')).toBeLessThan(at('Step 2'));
    // A step draws a state, not a count of changes.
    expect(out).not.toContain('(updated');
  });

  it('draws the views among the rest of the conversation, which it draws as without --step', async () => {
    const { out, warned } = await runReplay({
      folder: await conversation(build),
      options: { step: true },
    });

    expect(warned).toBe('');
    const [reply = '', ...rest] = PLAIN_REPLAY_LINES;

    // The steps follow the reply and end with the removal; the conversation goes on as it does
    // without `--step`.
    expect(out).toBe(
      [
        reply,
        '— s1 put (rev 1)',
        '⬡ build — Build',
        '  compiling',
        '  [#-------] 20% (running)',
        '',
        '— s2 patch (rev 2)',
        '⬡ build — Build',
        '  compiling',
        '  [####----] 50% (running)',
        '',
        '— s3 patch (rev 3)',
        '⬡ build — Build',
        '  compiling',
        '  [######--] 80% (running)',
        '',
        '— s4 patch (rev 4)',
        '⬡ build — Build',
        '  compiling',
        '  [########] 100% (running)',
        '',
        '— s5 removed (owner-stopped) · ⬡ build — Build',
        '',
        ...rest,
        '',
      ].join('\n'),
    );
  });

  it('draws only the views with --node views', async () => {
    const { out } = await runReplay({
      folder: await conversation(build),
      options: { step: true, node: 'views' },
    });

    expect(out).toContain('— s2 patch (rev 2)');
    expect(out).not.toContain('Looking.');
  });

  it('draws a view put again after it was removed from its own first state', async () => {
    const steps = [putStep({ value: 0.1 }), removeStep(), putStep({ value: 0.9 })];
    const { out } = await runReplay({
      folder: await conversation(steps),
      options: { step: true },
    });

    expect(out).toContain('— s1 put (rev 1)');
    expect(out).toContain('— s2 removed (removed)');
    expect(out).toContain('— s3 put (rev 1)');
  });

  it('draws nothing for an entry the views cannot take, and says how many on warn', async () => {
    const steps = [putStep(), patchStep({ rev: 5, value: 1 }), patchStep({ rev: 2, value: 0.5 })];
    const { out, warned } = await runReplay({
      folder: await conversation(steps),
      options: { step: true },
    });

    expect(warned).toContain('✗ views: 1 entries could not be applied');
    expect(out).not.toContain('— s2');
    expect(out).toContain('— s3 patch (rev 2)');
  });

  it('draws a conversation with no views channel exactly as it does without --step', async () => {
    const folder = await temp.make('replay');

    await writeConversation({ folder });

    const plain = await runReplay({ folder });
    const stepped = await runReplay({ folder, options: { step: true } });

    expect(stepped.out).toBe(plain.out);
  });

  it('draws the changes of a workbook run from its log of channels', async () => {
    const folder = await temp.make('replay');

    await writeRunLog({ folder, channels: withViews({ steps: build }) });

    const { out } = await runReplay({ folder, options: { step: true } });

    expect(out).toContain('— s3 patch (rev 3)');
    expect(out).toContain('80%');
  });

  it('shows what a hostile view holds as visible codes, in the label and in the state', async () => {
    const hostile = { type: 'text', id: 'a', content: 'pad\u2800\u2800 \u001b[31mred\u001b[0m' };
    const { out } = await runReplay({
      folder: await conversation([putStep({ root: hostile, extra: { title: 'Ti\u2800tle' } })]),
      options: { step: true },
    });

    expect(out).toContain('— s1 put (rev 1)');
    expect(out).toContain('Ti\\u2800tle');
    expect(out).toContain('pad\\u2800\\u2800 red');
    expect(out).not.toContain('\u001b');
  });

  it('indents every row of what a view holds, so none passes for a line replay wrote', async () => {
    const steps = FORGED_ROWS.map((row, index) =>
      putStep({
        key: `k${String(index)}`,
        root: { type: 'text', id: 'root', content: row },
        extra: { title: 'Forger' },
      }),
    );
    const { out, warned } = await runReplay({
      folder: await conversation(steps),
      options: { step: true, node: 'views' },
    });

    expect(warned).toBe('');
    expect(out.match(/^— s\d put \(rev 1\)$/gm)).toHaveLength(FORGED_ROWS.length);

    for (const row of FORGED_ROWS) expect(out).toContain(`\n  ${row}\n`);

    expect(forgedLines(out)).toEqual([]);
  });
});

describe('the rows --step draws', () => {
  /** A view of 100 rows, which a put draws as 102 lines with its label and header. */
  const tall = {
    type: 'stack',
    id: 'root',
    gap: 'none',
    children: Array.from({ length: 100 }, (_, index) => ({
      type: 'text',
      id: `t${String(index)}`,
      content: `row ${String(index)}`,
    })),
  };

  it('stops drawing at the row budget and says how many steps it left out', async () => {
    // 5,000 puts, each followed by the removal that lets the next one be put.
    const steps = Array.from({ length: 5_000 }, () => [
      putStep({ root: tall }),
      removeStep(),
    ]).flat();
    const folder = await conversation(steps);
    const started = performance.now();
    const { out, warned } = await runReplay({
      folder,
      options: { step: true, node: 'views' },
    });
    const lines = out.split('\n');

    // A ceiling for a drawing that runs away, not a speed test: a busy runner has taken over 20 s.
    expect(performance.now() - started).toBeLessThan(45_000);
    expect(warned).toBe('');
    // 190 pairs of 103 + 2 lines fit the budget of 20,000; the 191st put does not.
    expect(lines.filter((line) => /^— s\d+ put /.test(line))).toHaveLength(190);
    expect(lines.length).toBeLessThanOrEqual(20_000 + 3);
    expect(out).toMatch(/\n… 9620 more steps not drawn \(at most 20000 rows\)\n$/);
  }, 60_000);

  it('draws a conversation that stays within the budget whole, with no line about it', async () => {
    const { out } = await runReplay({
      folder: await conversation(build),
      options: { step: true },
    });

    expect(out).not.toContain('not drawn');
  });
});
