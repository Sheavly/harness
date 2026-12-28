import { describe, expect, it } from 'vitest';
import { MAX_VIEW_BYTES } from '@sheavly/protocol/view/component.constants';
import { ui } from '../../builders/builders.utils.js';
import { normaliseWithRules } from '../normalise.utils.js';
import { MARKDOWN_MEMO_ENTRY_BYTES, MARKDOWN_MEMO_SIZE } from '../normalise-markdown.constants.js';
import type { MarkdownExpansion } from '../normalise-markdown.types.js';
import { createMarkdownMemo } from '../normalise-markdown-memo.utils.js';
import { markdownRule } from '../normalise-markdown.utils.js';

const small = (text: string): MarkdownExpansion => ({
  ok: true,
  children: [{ type: 'text', content: text }],
});

/** `memo.expand` for a source at a place, counting the times `make` ran. */
function expander() {
  const memo = createMarkdownMemo();
  let made = 0;

  return {
    memo,
    made: () => made,
    expand: (source: string, idPrefix = 'md-0') =>
      memo.expand({
        source,
        idPrefix,
        make: () => {
          made += 1;

          return small(source);
        },
      }),
  };
}

describe('the markdown memo', () => {
  it('keeps 64 results, least recently used out first', () => {
    const { memo, expand } = expander();

    for (let index = 0; index < MARKDOWN_MEMO_SIZE; index += 1) expand(`s${String(index)}`);

    expand('s0');
    expand('new');
    expand('s0');

    expect(memo.stats()).toMatchObject({ hits: 2, misses: 65, size: 64 });

    expand('s1');

    // `new` pushed out `s1`, the oldest use, not `s0`, which was read again just before.
    expect(memo.stats().misses).toBe(66);
  });

  it('keys by the source and the place: the same text in two places is two entries', () => {
    const { made, expand } = expander();

    expand('same', 'md-0');
    expand('same', 'md-1');
    expand('same', 'md-0');

    expect(made()).toBe(2);
  });

  it('serves a copy: changing a hit never changes what the memo holds', () => {
    const { expand } = expander();
    const first = expand('text');

    if (!first.ok) throw new Error('refused');

    first.children[0] = { type: 'markdown' };

    expect(expand('text')).toEqual(small('text'));
    expect(expand('text')).not.toBe(expand('text'));
  });

  it('keeps a refusal as its code, and never keeps what is over one view of bytes', () => {
    const memo = createMarkdownMemo();
    let made = 0;
    const big = (): MarkdownExpansion => {
      made += 1;

      // One view's bytes (the wire's cap) and the text's own: more than the memo may keep.
      return small('x'.repeat(MAX_VIEW_BYTES));
    };
    const refused = (): MarkdownExpansion => {
      made += 1;

      return { ok: false, code: 'too_deep' };
    };

    memo.expand({ source: 'big', idPrefix: 'md', make: big });
    memo.expand({ source: 'big', idPrefix: 'md', make: big });
    memo.expand({ source: 'no', idPrefix: 'md', make: refused });
    memo.expand({ source: 'no', idPrefix: 'md', make: refused });

    expect(made).toBe(3);
    expect(memo.stats().size).toBe(1);
  });

  it('is bounded in memory by construction: every kept entry is one view of bytes at most', () => {
    // Sources whose expansion is as large as a view may be: 64 distinct ones fill the memo.
    const memo = createMarkdownMemo();
    const rules = [markdownRule({ memo })];
    const large = (seed: number) =>
      Array.from({ length: 70 }, (_, row) => `*${String(seed)}* ${'a '.repeat(60)}${String(row)}`)
        .map((paragraph) => `${paragraph}\n\n`)
        .join('');

    for (let seed = 0; seed < MARKDOWN_MEMO_SIZE + 10; seed += 1) {
      normaliseWithRules({ authored: ui.markdown(large(seed)), rules });
    }

    const { size, bytes } = memo.stats();

    expect(size).toBe(MARKDOWN_MEMO_SIZE);
    // Entries are as big as a view may be, and the total is still at most capacity views: about
    // 3 MiB of data, where the parser's trees for the same sources came to hundreds of megabytes.
    expect(bytes).toBeGreaterThan(MARKDOWN_MEMO_SIZE * 5000);
    expect(bytes).toBeLessThanOrEqual(MARKDOWN_MEMO_SIZE * MARKDOWN_MEMO_ENTRY_BYTES);
    expect(MARKDOWN_MEMO_ENTRY_BYTES).toBe(MAX_VIEW_BYTES);
  });

  it('keeps the total bytes right as entries leave', () => {
    const memo = createMarkdownMemo(2);
    const put = (source: string) =>
      memo.expand({ source, idPrefix: 'md', make: () => small(source) });

    put('aaaa');
    put('bbbbbb');
    put('cc');

    expect(memo.stats()).toMatchObject({ size: 2 });
    // The JSON of each entry, and its key (`md:` and the source) at two bytes a character.
    const bytes = (text: string) =>
      JSON.stringify([{ type: 'text', content: text }]).length + 2 * `md:${text}`.length;

    expect(memo.stats().bytes).toBe(bytes('bbbbbb') + bytes('cc'));
  });

  it('holds no parser tree: a kept entry is plain JSON of components', () => {
    const memo = createMarkdownMemo();
    const rules = [markdownRule({ memo })];

    normaliseWithRules({ authored: ui.markdown('# T\n\n- a\n- b\n\n| a |\n|-|\n| 1 |'), rules });

    // A second put at the same place is a copy of the first, equal in JSON and sharing nothing.
    const again = normaliseWithRules({
      authored: ui.markdown('# T\n\n- a\n- b\n\n| a |\n|-|\n| 1 |'),
      rules,
    });

    expect(memo.stats()).toMatchObject({ hits: 1, misses: 1 });
    expect(JSON.parse(JSON.stringify(again))).toEqual(again);
  });
});
