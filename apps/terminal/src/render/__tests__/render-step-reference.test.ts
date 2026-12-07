import { describe, expect, it } from 'vitest';
import { stepOutputsText } from '../../outputs/step-output-text.utils.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { createChatLook } from '../chat-look.utils.js';

const REFERENCE =
  'Full output: output_ref=6cdeef68-50d4-4713-b5bd-eca08d90d735 (126 bytes stored, complete)';
const lines = (count: number) =>
  Array.from({ length: count }, (_, index) => `line ${index + 1}`).join('\n');
const run = (content: string) => ({
  n: 1,
  callId: 'c1',
  description: 'Run',
  result: { content },
});

describe('a command result that ends with the reference the harness writes for the model', () => {
  const setup = () => itemRenderer(createChatLook({ columns: () => 80 }));

  it('shows it neither in the rows nor in /output, and the char count still counts it', () => {
    const { hear, out, renderer } = setup();
    const content = `${lines(12)}\n${REFERENCE}`;

    hear(itemFeed.toolDone(run(content)));

    expect(out()).toContain(`${content.length} chars`);
    expect(out()).toContain('line 12');
    expect(out()).not.toContain('Full output');
    expect(out()).not.toContain('output_ref');

    const kept = stepOutputsText({ outputs: renderer.outputs.outputs, target: '1' });

    expect(kept).toContain('line 12');
    expect(kept).not.toContain('output_ref');
    expect(renderer.outputs.outputs[0]?.lines).toBe(12);
  });

  it('keeps a reference-shaped last line of a file read and of a search: the harness wrote none', () => {
    const read = { kind: 'file_read', path: 'a.txt', startLine: 1, endLine: 13, totalLines: 13 };
    const search = {
      kind: 'grep_matches',
      mode: 'files',
      truncated: false,
      files: ['a', 'b', 'c', 'd', 'e'],
    };

    for (const [name, artifact] of [
      ['read_file', read],
      ['grep', search],
    ] as const) {
      const { hear, out, renderer } = setup();
      const content = `${lines(12)}\n${REFERENCE}`;

      hear(
        itemFeed.toolDone({ ...run(content), name, result: { content, artifacts: [artifact] } }),
      );

      expect(out()).not.toContain('Full output');
      expect(stepOutputsText({ outputs: renderer.outputs.outputs, target: '1' })).toContain(
        'output_ref=6cdeef68',
      );
    }
  });

  it('keeps a line that starts like it earlier in the result', () => {
    const { hear, out, renderer } = setup();

    hear(itemFeed.toolDone(run(`${REFERENCE}\n${lines(5)}`)));

    expect(out()).toContain('line 5');
    expect(stepOutputsText({ outputs: renderer.outputs.outputs, target: '1' })).toContain(
      'output_ref=6cdeef68',
    );
  });
});
