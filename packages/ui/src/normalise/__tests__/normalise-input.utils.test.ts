import { describe, expect, it, vi } from 'vitest';
import { MAX_AUTHORED_BYTES } from '../normalise.constants.js';
import { copyAuthoredInput, normaliseView } from '../normalise.utils.js';

describe('copyAuthoredInput', () => {
  it('copies plain JSON, however it is shaped, and does not walk the components', () => {
    const authored = { type: 'nope', children: [1, 'a', null] };
    const taken = copyAuthoredInput(authored);

    expect(taken).toEqual({ ok: true, copy: authored });
    expect(taken.ok && taken.copy).not.toBe(authored);
  });

  it('drops an undefined field and applies toJSON, as the wire does', () => {
    const taken = copyAuthoredInput({ a: undefined, b: { toJSON: () => 'x' } });

    expect(taken).toEqual({ ok: true, copy: { b: 'x' } });
  });

  it('refuses a value over the authored size, a cycle and a BigInt as too big', () => {
    const cyclic: Record<string, unknown> = {};

    cyclic.self = cyclic;

    const tooBig = { ok: false, issues: [{ path: 'root', code: 'too_big' }] };

    expect(copyAuthoredInput('x'.repeat(MAX_AUTHORED_BYTES + 1))).toEqual(tooBig);
    expect(copyAuthoredInput(cyclic)).toEqual(tooBig);
    expect(copyAuthoredInput({ n: 1n })).toEqual(tooBig);
  });

  it('refuses a value that has no JSON form', () => {
    const wrongShape = { ok: false, issues: [{ path: 'root', code: 'invalid_type' }] };

    expect(copyAuthoredInput(undefined)).toEqual(wrongShape);
    expect(copyAuthoredInput(() => 1)).toEqual(wrongShape);
  });

  it('refuses an own __proto__ key at its object', () => {
    expect(copyAuthoredInput(JSON.parse('{"a":{"__proto__":1}}'))).toEqual({
      ok: false,
      issues: [{ path: 'root.a', code: 'invalid_type' }],
    });
  });

  it('reads a getter once: what it answers later is not seen', () => {
    let reads = 0;
    const authored = {
      get value(): number {
        reads += 1;

        return reads;
      },
    };

    expect(copyAuthoredInput(authored)).toEqual({ ok: true, copy: { value: 1 } });
    expect(reads).toBe(1);
  });

  it('refuses code that throws while the value is read, as a wrong shape, never throwing', () => {
    const hostile = {
      get content(): string {
        throw new Error('secret');
      },
    };

    expect(copyAuthoredInput(hostile)).toEqual({
      ok: false,
      issues: [{ path: 'root', code: 'invalid_type' }],
    });
  });

  it('never throws on a value 100,000 levels deep', () => {
    expect(() => copyAuthoredInput(deepArray())).not.toThrow();
  });

  it('refuses a text the parser overflows the stack on, whatever the Node build allows', () => {
    const parse = vi.spyOn(JSON, 'parse').mockImplementation(() => {
      throw new RangeError('Maximum call stack size exceeded');
    });

    try {
      expect(copyAuthoredInput({ type: 'text', content: 'a' })).toEqual({
        ok: false,
        issues: [{ path: 'root', code: 'too_deep' }],
      });
    } finally {
      parse.mockRestore();
    }
  });

  it('does not hide any other error of the parser', () => {
    const parse = vi.spyOn(JSON, 'parse').mockImplementation(() => {
      throw new SyntaxError('not json');
    });

    try {
      expect(() => copyAuthoredInput({ type: 'text', content: 'a' })).toThrow(SyntaxError);
    } finally {
      parse.mockRestore();
    }
  });
});

function deepArray(): unknown {
  let node: unknown = [];

  for (let level = 0; level < 100_000; level += 1) node = [node];

  return node;
}

describe('normaliseView reads the author’s object once', () => {
  it('answers, never throws, for a getter that is small at first and 100,000 deep on a later read', () => {
    const deep = deepArray();
    let reads = 0;
    const authored = {
      type: 'stack',
      get children(): unknown[] {
        reads += 1;

        return reads >= 7 ? [deep] : [];
      },
    };

    expect(() => normaliseView(authored)).not.toThrow();
    expect(reads).toBeLessThanOrEqual(1);
  });

  it('uses the first answer of a getter for everything', () => {
    let reads = 0;
    const authored = {
      type: 'text',
      get content(): string {
        reads += 1;

        return reads === 1 ? 'first' : 'later';
      },
    };
    const result = normaliseView(authored);

    expect(result).toEqual({ ok: true, view: { type: 'text', content: 'first' } });
    expect(reads).toBe(1);
  });

  it('answers the same for a frozen input as for a plain one', () => {
    const plain = { type: 'stack', children: [{ type: 'text', content: 'a' }] };
    const frozen = Object.freeze({
      type: 'stack',
      children: Object.freeze([Object.freeze({ type: 'text', content: 'a' })]),
    });

    expect(normaliseView(frozen)).toEqual(normaliseView(plain));
    expect(normaliseView(frozen).ok).toBe(true);
  });
});
