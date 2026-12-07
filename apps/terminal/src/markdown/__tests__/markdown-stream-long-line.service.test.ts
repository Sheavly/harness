import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownStream } from '../markdown-stream.service.js';

const stream = () =>
  new MarkdownStream({
    render: (markdown) => markdown.split('\n'),
    drawFence: () => ({ open: () => [], line: (code) => [code], close: () => [] }),
  });

/** Adds up the length of the text each of these string methods is called on. */
function countScannedCharacters(): { total: () => number } {
  let scanned = 0;

  for (const method of ['includes', 'indexOf', 'split', 'replaceAll'] as const) {
    const original = Reflect.get(String.prototype, method) as (
      this: string,
      ...args: unknown[]
    ) => unknown;

    vi.spyOn(String.prototype, method).mockImplementation(function (
      this: string,
      ...args: unknown[]
    ) {
      scanned += this.length;

      return original.apply(this, args);
    } as never);
  }

  return { total: () => scanned };
}

describe('MarkdownStream on one long unfinished line', () => {
  afterEach(() => vi.restoreAllMocks());

  it.each(['', '```ts\n'])(
    'reads a delta once: 1 MB in 10,000 deltas of one line scans about 1 MB (prefix %j)',
    (prefix) => {
      const markdown = stream();
      const delta = 'x'.repeat(100);

      markdown.push(prefix);

      const counter = countScannedCharacters();

      for (let index = 0; index < 10_000; index++) markdown.push(delta);

      const whileWriting = counter.total();

      expect(markdown.pending).toHaveLength(1_000_000);
      markdown.push('\n');
      // Each delta is read once, and the line again when it ends: a rescan per delta would be 5e9.
      expect(whileWriting).toBeLessThanOrEqual(1_000_000 + 10_000);
      expect(counter.total()).toBeLessThanOrEqual(4_000_000);
    },
  );

  it.each(['', 'a\n'])(
    'reads pending after every piece without joining the line again: 1 MB in 20,000 pieces (prefix %j)',
    (prefix) => {
      const markdown = stream();
      const original = Array.prototype.join;
      let joined = 0;

      markdown.push(prefix);
      vi.spyOn(Array.prototype, 'join').mockImplementation(function (
        this: unknown[],
        separator?: string,
      ) {
        const text = original.call(this, separator);

        joined += text.length;

        return text;
      });

      for (let index = 0; index < 20_000; index++) {
        markdown.push('x'.repeat(50));
        expect(markdown.pending.length).toBe(prefix.length + (index + 1) * 50);
      }

      // A join of the line per read would copy 1e10 characters; a constant factor of the input is allowed.
      expect(joined).toBeLessThanOrEqual(2 * 1_000_000);
    },
  );

  it('joins a carriage return and a newline that arrive in different pieces', () => {
    const markdown = stream();

    markdown.push('a\r');
    markdown.push('');

    expect(markdown.push('\nb\n')).toBe('');
    expect(markdown.pending).toBe('a\nb');
  });
});
