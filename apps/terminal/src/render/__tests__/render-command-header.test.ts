import { describe, expect, it } from 'vitest';
import { failuresText } from '../../failures/failures-text.utils.js';
import { stepOutputsText } from '../../outputs/step-output-text.utils.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';

const { toolDone } = itemFeed;
const kind = 'tool_outcome';
const exited = (exitCode: number) => ({ kind, status: 'exited', exitCode });
const setup = () => itemRenderer(createChatLook({ columns: () => 100 }));

/** A `run_command` item whose command is `callId` (the feed's own rule) and whose result is `content`. */
function run(params: { content: string; artifacts?: object[]; callId?: string; n?: number }) {
  const { content, artifacts, callId = 'c1', n = 1 } = params;

  return { n, callId, description: 'Run', result: { content, ...(artifacts && { artifacts }) } };
}

/** The lines under the step's result row (what it printed), without the indent. */
const printedRows = (out: string) =>
  out
    .split('\n')
    .slice(2)
    .filter((row) => row !== '')
    .map((row) => row.trim());

describe('a failed command is drawn without the two lines the harness wrote first', () => {
  it.each([1, 127, 255])(
    'drops `$ <command>` and `[exit code %i]` and keeps the output',
    (code) => {
      const { hear, out, renderer } = setup();
      const content = `$ c1\n[exit code ${code}]\nboom\nsecond`;

      hear(toolDone(run({ content, artifacts: [exited(code)] })));

      expect(out().split('\n')).toEqual([
        '⏺ Run  $ c1',
        // The count is the whole text, the two lines included.
        `  ⎿ ✗ exit ${code} · ${content.length} chars · 0.3s`,
        '    boom',
        '    second',
        '',
      ]);
      expect(renderer.failures.failures[0]?.content.split('\n')).toEqual([
        `exit ${code}`,
        'boom',
        'second',
      ]);
    },
  );

  it('drops them for a timeout and for a command that ended without a code', () => {
    const { hear, out, renderer } = setup();

    hear(
      toolDone(
        run({ content: '$ c1\n[timed out]\nslow', artifacts: [{ kind, status: 'timed_out' }] }),
      ),
      toolDone(
        run({
          content: '$ c2\n[exit code unknown]\npartial',
          artifacts: [{ kind, status: 'no_exit_code' }],
          callId: 'c2',
          n: 2,
        }),
      ),
    );

    expect(out()).not.toContain('[timed out]');
    expect(out()).not.toContain('[exit code unknown]');
    expect(out()).not.toContain('    $ c');
    expect(renderer.failures.failures.map(({ content }) => content)).toEqual([
      'timed out\nslow',
      'no exit code\npartial',
    ]);
  });

  it('drops them for a command that printed nothing, which then has no rows under its result', () => {
    const { hear, out, renderer } = setup();

    hear(toolDone(run({ content: '$ c1\n[exit code 3]', artifacts: [exited(3)] })));

    expect(out()).toBe('⏺ Run  $ c1\n  ⎿ ✗ exit 3 · 18 chars · 0.3s\n');
    expect(renderer.failures.failures[0]?.content).toBe('exit 3');
  });

  it('drops them from a command that spans lines, which the title shows on one', () => {
    const { hear, out } = setup();

    hear(
      toolDone(
        run({
          content: '$ echo a\nb\n[exit code 2]\nboom',
          artifacts: [exited(2)],
          callId: 'echo a\nb',
        }),
      ),
    );

    expect(printedRows(out())).toEqual(['boom']);
  });

  it('shows the text as it was for a result with no outcome (stored before it existed)', () => {
    const { hear, out, renderer } = setup();

    hear(toolDone(run({ content: '$ c1\n[exit code 3]\nboom' })));

    expect(printedRows(out())).toEqual(['$ c1', '[exit code 3]', 'boom']);
    expect(renderer.failures.failures).toHaveLength(0);
  });

  it('never drops a line the command printed itself, whatever it looks like', () => {
    const { hear, out, renderer } = setup();
    // The harness's two lines, then output that begins with the same two lines and an exit 0.
    const content = '$ c1\n[exit code 3]\n$ c1\n[exit code 0]\nreal';

    hear(toolDone(run({ content, artifacts: [exited(3)] })));

    expect(printedRows(out())).toEqual(['$ c1', '[exit code 0]', 'real']);
    expect(renderer.failures.failures[0]?.content.split('\n')).toEqual([
      'exit 3',
      '$ c1',
      '[exit code 0]',
      'real',
    ]);
  });

  it('drops nothing when the lines are not where the harness writes them, or are not its own', () => {
    const { hear, out } = setup();

    hear(
      // The status line is not the one the outcome's ending is written as.
      toolDone(run({ content: '$ c1\n[exit code 0]\nboom', artifacts: [exited(3)] })),
      // The echo is of another command than the call's.
      toolDone(run({ content: '$ other\n[exit code 3]\nboom', artifacts: [exited(3)], n: 2 })),
      // The command's own output comes first.
      toolDone(
        run({ content: 'boom\n$ c3\n[exit code 3]', artifacts: [exited(3)], callId: 'c3', n: 3 }),
      ),
      // A timeout whose text says an exit code.
      toolDone(
        run({
          content: '$ c4\n[exit code 3]\nx',
          artifacts: [{ kind, status: 'timed_out' }],
          callId: 'c4',
          n: 4,
        }),
      ),
    );

    for (const kept of ['[exit code 0]', '$ other', '[exit code 3]', '$ c3', '$ c4']) {
      expect(out()).toContain(`    ${kept}`);
    }
  });

  it('keeps a successful command’s two lines, which no status row repeats', () => {
    const { hear, out } = setup();

    hear(toolDone(run({ content: '$ c1\n[exit code 0]\nok', artifacts: [exited(0)] })));

    expect(printedRows(out())).toEqual(['$ c1', '[exit code 0]', 'ok']);
  });
});

describe('a marker says what is left out, and only what is', () => {
  it('has none for a failed command whose output fits, and no pointer to /errors', () => {
    const { hear, out, renderer } = setup();

    hear(toolDone(run({ content: '$ c1\n[exit code 3]\nboom', artifacts: [exited(3)] })));

    expect(out()).not.toContain('▸');
    expect(out()).not.toContain('/errors');
    expect(renderer.outputs.outputs).toHaveLength(0);
    // Still listed, so `/errors 1` works and the list says which number it is.
    expect(failuresText({ failures: renderer.failures.failures, target: undefined })).toContain(
      '#1',
    );
  });

  it('counts exactly the earlier lines of a failed command whose output is longer than the tail', () => {
    const { hear, out, renderer } = setup();
    const lines = ['a', 'b', 'c', 'd', 'e', 'f'];

    hear(
      toolDone(
        run({ content: `$ c1\n[exit code 3]\n${lines.join('\n')}`, artifacts: [exited(3)] }),
      ),
    );

    expect(printedRows(out())).toEqual(['▸ 2 earlier lines · /output 1', 'c', 'd', 'e', 'f']);
    // What the marker points at holds all of it, and the entry for /errors says why it is listed.
    expect(stepOutputsText({ outputs: renderer.outputs.outputs, target: '1' })).toContain('    a');
    expect(out()).not.toContain('/errors');
  });

  it('has none for a command whose output fits the tail, and counts the lines cut when it does not', () => {
    const fits = setup();
    const cut = setup();

    fits.hear(toolDone(run({ content: '$ c1\n[exit code 0]\nok', artifacts: [exited(0)] })));
    cut.hear(
      toolDone(run({ content: '$ c1\n[exit code 0]\n1\n2\n3\n4\n5', artifacts: [exited(0)] })),
    );

    expect(fits.out()).not.toContain('▸');
    expect(printedRows(cut.out())).toEqual(['▸ 3 earlier lines · /output 1', '2', '3', '4', '5']);
  });

  it('has none for a tool failure that is one line which fits, and keeps nothing', () => {
    const { hear, out, renderer } = setup();

    hear(
      toolDone({
        n: 1,
        callId: 'c1',
        description: 'Run',
        result: { content: 'no such file', isError: true },
      }),
    );

    expect(out()).not.toContain('▸');
    expect(renderer.failures.failures).toHaveLength(0);
  });

  it('counts the lines of a tool failure the first line leaves out, which is true', () => {
    const { hear, out, renderer } = setup();
    const content = 'Tool grep failed: rg: regex parse error:\n  (\n  ^\nerror: unclosed group';

    hear(
      toolDone({ n: 1, callId: 'c1', description: 'Search', result: { content, isError: true } }),
    );

    expect(out()).toContain('▸ 3 more lines · /errors 1');
    expect(failuresText({ failures: renderer.failures.failures, target: '1' })).toContain(
      'error: unclosed group',
    );
  });

  it('says a one-line failure that was cut to its line has a full message', () => {
    const { hear, out } = setup();

    hear(
      toolDone({
        n: 1,
        callId: 'c1',
        description: 'Run',
        result: { content: `Tool x failed: ${'long '.repeat(40)}`, isError: true },
      }),
    );

    expect(out()).toContain('▸ full message · /errors 1');
  });
});
