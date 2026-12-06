import { describe, expect, it } from 'vitest';
import { VIEW_ISSUE_CODES } from '@sheavly/protocol/view/component.constants';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import { normaliseView } from '../normalise.utils.js';

type Shape = 'array' | 'object';

/** A value nested `depth` levels, built without recursion (no stringify: it overflows on Node 24). */
function nested(params: { shape: Shape; depth: number }): unknown {
  const wrap = (inner: unknown): unknown => (params.shape === 'array' ? [inner] : { a: inner });
  const levels = Array.from({ length: params.depth - 1 });

  return levels.reduce<unknown>((inner) => wrap(inner), null);
}

const parsed = (json: string): unknown => JSON.parse(json);

const button = (action: unknown) => ({ type: 'button', id: 'b', label: 'b', action });

/** Where a hostile value can sit in an authored view. */
const PLACES: Record<string, (value: unknown) => unknown> = {
  'an action payload': (value) => button({ name: 'go', payload: value }),
  'a payload inside a stack': (value) => ({
    type: 'stack',
    children: [{ type: 'text', content: 'a' }, button({ name: 'go', payload: value })],
  }),
  'a table paging payload': (value) => ({
    type: 'table',
    columns: [{ key: 'a', label: 'A' }],
    rows: [],
    paging: { next: { name: 'go', payload: value } },
  }),
  'an unknown key': (value) => ({ type: 'text', content: 'a', extra: value }),
  'the text content': (value) => ({ type: 'text', content: value }),
};

const cases = Object.entries(PLACES).flatMap(([place, build]) =>
  [2000, 20_000, 100_000].flatMap((depth) =>
    (['array', 'object'] as const).map((shape) => ({ place, build, depth, shape })),
  ),
);

describe.each(cases)('a hostile value $depth levels of $shape deep in $place', (hostile) => {
  it('is refused with catalogue codes and paths, never thrown', () => {
    const result = normaliseView(hostile.build(nested(hostile)));

    expect(result.ok).toBe(false);

    if (result.ok) return;

    for (const issue of result.issues) {
      expect(VIEW_ISSUE_CODES).toContain(issue.code);
      expect(issue.path.startsWith('root')).toBe(true);
    }
  });
});

describe('an action payload within the depth bound', () => {
  it('normalises to a view the wire accepts', () => {
    const result = normaliseView(
      button({ name: 'go', payload: nested({ shape: 'object', depth: 30 }) }),
    );

    expect(result.ok).toBe(true);

    if (result.ok) expect(validateView(result.view)).toEqual([]);
  });
});

describe('hostile keys', () => {
  it('refuses `__proto__` as an own key anywhere, in a payload too', () => {
    const inPayload = parsed(
      '{"type":"button","id":"b","label":"b","action":{"name":"go","payload":{"__proto__":1}}}',
    );
    const onComponent = parsed('{"type":"text","content":"a","__proto__":{"x":1}}');

    for (const authored of [inPayload, onComponent]) {
      expect(normaliseView(authored)).toEqual({
        ok: false,
        issues: [expect.objectContaining({ code: 'invalid_type' })],
      });
    }
  });

  it('keeps `constructor` as a plain payload key and refuses it as a component key', () => {
    const payload = normaliseView(button({ name: 'go', payload: { constructor: 1, toString: 2 } }));
    const extra = normaliseView({ type: 'text', content: 'a', constructor: 1 });

    expect(payload.ok).toBe(true);
    expect(extra.ok).toBe(false);
  });
});

describe('input that is not JSON data', () => {
  const refusedAtRoot = [{ path: 'root', code: 'invalid_type' }];

  it('refuses a getter that throws when the input is first read, without throwing', () => {
    const authored = {
      type: 'text',
      get content(): string {
        throw new Error('getter failed');
      },
    };

    expect(normaliseView(authored)).toEqual({ ok: false, issues: refusedAtRoot });
  });

  it('refuses a Proxy whose trap throws, and a toJSON that throws', () => {
    const proxy = new Proxy(
      { type: 'text', content: 'a' },
      {
        ownKeys(): never {
          throw new Error('trap failed');
        },
      },
    );
    const toJson = {
      type: 'text',
      content: 'a',
      toJSON(): never {
        throw new Error('toJSON failed');
      },
    };

    expect(normaliseView(proxy)).toEqual({ ok: false, issues: refusedAtRoot });
    expect(normaliseView(toJson)).toEqual({ ok: false, issues: refusedAtRoot });
  });

  it('keeps no part of the author’s error in what it answers', () => {
    const authored = {
      type: 'text',
      get content(): string {
        throw new Error('secret getter message');
      },
    };

    expect(JSON.stringify(normaliseView(authored))).not.toContain('secret');
  });

  it('is inside the contract when a getter throws only on a later read: it is read once', () => {
    let reads = 0;
    const authored = {
      type: 'text',
      get content(): string {
        reads += 1;

        if (reads > 1) throw new Error('second read failed');

        return 'a';
      },
    };

    expect(normaliseView(authored)).toEqual({ ok: true, view: { type: 'text', content: 'a' } });
    expect(reads).toBe(1);
  });
});
