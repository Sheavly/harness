import { describe, expect, it } from 'vitest';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';

const { toolDone } = itemFeed;
const lines = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n');
const run = (content: string) => ({ n: 1, callId: 'c1', description: 'Run', result: { content } });

describe('Renderer.item: what a step printed', () => {
  const setup = (columns = 80) => itemRenderer(createChatLook({ columns: () => columns }));

  it('shows the last lines of a command under its result, and keeps the whole output', () => {
    const { hear, out, renderer } = setup();

    hear(toolDone(run(lines(12))));

    expect(out()).toBe(
      '⏺ Run  $ c1\n  ⎿ ✓ 86 chars · 0.3s\n    ▸ 8 earlier lines · /output 1\n    line 9\n    line 10\n    line 11\n    line 12\n',
    );
    expect(renderer.outputs.outputs).toHaveLength(1);
    expect(renderer.outputs.outputs[0]?.lines).toBe(12);
    expect(renderer.latestExpandable).toBe('output');
  });

  it('shows a short output whole with no marker and keeps nothing', () => {
    const { hear, out, renderer } = setup();

    hear(toolDone(run('one\ntwo')));

    expect(out()).toBe('⏺ Run  $ c1\n  ⎿ ✓ 7 chars · 0.3s\n    one\n    two\n');
    expect(renderer.outputs.outputs).toHaveLength(0);
    expect(renderer.latestExpandable).toBeUndefined();
  });

  it('never prints more than the bound, whatever the output holds', () => {
    const { hear, out } = setup();

    hear(toolDone(run(lines(5000))));

    // Title, result, marker and four rows.
    expect(
      out()
        .split('\n')
        .filter((row) => row !== ''),
    ).toHaveLength(7);
  });

  it('shows a search’s count and first matches from its artifact', () => {
    const { hear, out, renderer } = setup();
    const matches = Array.from({ length: 6 }, (_, index) => ({
      path: `src/f${index}.ts`,
      line: index + 1,
      text: 'x',
    }));

    hear(
      toolDone({
        n: 1,
        name: 'grep',
        description: 'Search',
        result: {
          content: matches.map(({ path, line }) => `${path}:${line}:x`).join('\n'),
          artifacts: [
            {
              kind: 'grep_matches',
              pattern: 'x',
              searched: '.',
              truncated: false,
              skipped: '',
              mode: 'content',
              matches,
            },
          ],
        },
      }),
    );

    expect(out()).toContain(
      '    6 matches in 6 files\n    src/f0.ts:1  x\n    src/f1.ts:2  x\n    src/f2.ts:3  x\n    ▸ 3 more matches · /output 1\n',
    );
    expect(renderer.outputs.outputs[0]?.title).toBe('Search');
  });

  it('shows nothing under a tool that is not a command or a search, or a command that printed nothing', () => {
    const { hear, out } = setup();

    hear(toolDone({ n: 1, name: 'read_file', description: 'Read', result: { content: 'text' } }));
    hear(toolDone({ ...run(''), n: 2 }));

    expect(out()).not.toContain('text\n');
    expect(out()).toBe('⏺ Read\n  ⎿ ✓ 4 chars · 0.3s\n⏺ Run  $ c1\n  ⎿ ✓ 0 chars · 0.3s\n');
  });

  it('cuts a long row at the width the look is told, which it reads at each result', () => {
    let columns = 60;
    const { hear, out } = itemRenderer(createChatLook({ columns: () => columns }));

    hear(toolDone(run('x'.repeat(200))));
    columns = 30;
    hear(toolDone({ ...run('y'.repeat(200)), n: 2 }));

    const rows = out().split('\n');

    expect(rows.find((row) => row.includes('x'))?.length).toBe(60 - 6 + 4);
    expect(rows.find((row) => row.includes('y'))?.length).toBe(30 - 6 + 4);
  });

  it('shows no output for a failed step: its failure line is what shows', () => {
    const { hear, out } = setup();

    hear(
      toolDone({
        n: 1,
        callId: 'c1',
        description: 'Run',
        result: { content: 'a\nb', isError: true },
      }),
    );

    expect(out()).not.toContain('earlier');
    expect(out()).toContain('/errors 1');
  });

  it('escapes every row: a command’s output is not trusted', () => {
    const { hear, out, raw } = setup();

    hear(toolDone(run('safe\n\u001b[2J\u001b]52;c;QUJD\u0007x\nbell\u0007 \u202e rtl')));

    expect(raw().includes('\u0007')).toBe(false);
    expect(raw().includes('\u202e')).toBe(false);
    expect(raw().includes('\u001b]')).toBe(false);
    expect(out()).toContain('bell\\u0007 \\u202e rtl');
  });

  it('draws nothing of it in the plain log, which keeps no output to expand', () => {
    const { hear, out, renderer } = itemRenderer(logLook);

    hear(toolDone(run(lines(12))));

    expect(out()).toBe('\n⏺ Run  $ c1\n    ✓ 86 chars · 0.3s\n');
    expect(renderer.outputs.outputs).toHaveLength(0);
  });
});
