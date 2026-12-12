import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { describe, expect, it } from 'vitest';
import { slotKey } from '../runtime-slot-key.utils.js';
import type { ViewRef } from '../runtime.types.js';

const extension = (name: string) => ({ by: 'extension', extension: name }) as const;
const id = (text: string) => componentIdSchema.parse(text);

describe('slotKey', () => {
  it('gives a different string to every pair a separator would merge, and one string for one pair', () => {
    // Hand-made refs are not validated: names and keys with the characters a separator would use.
    const pairs: { view: ViewRef; id: ReturnType<typeof id> }[] = [
      { view: { owner: extension('a/b'), key: 'c' }, id: id('go') },
      { view: { owner: extension('a'), key: 'b/c' }, id: id('go') },
      { view: { owner: extension('a'), key: 'b#go' }, id: id('x') },
      { view: { owner: extension('a'), key: 'b' }, id: id('go') },
      { view: { owner: extension('a:b'), key: 'c' }, id: id('go') },
      { view: { owner: extension('a'), key: 'b:c' }, id: id('go') },
      { view: { owner: extension('a1:b'), key: 'c' }, id: id('go') },
      { view: { owner: extension('harness'), key: 'c' }, id: id('go') },
      { view: { owner: { by: 'harness' }, key: 'c' }, id: id('go') },
      { view: { owner: { by: 'harness' }, key: 'c' }, id: id('go2') },
    ];

    expect(new Set(pairs.map((pair) => slotKey(pair))).size).toBe(pairs.length);
    expect(slotKey({ view: { owner: extension('a'), key: 'b' }, id: id('go') })).toBe(
      slotKey({ view: { owner: extension('a'), key: 'b' }, id: id('go') }),
    );
  });
});
