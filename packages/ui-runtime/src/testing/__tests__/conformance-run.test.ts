import { describe, expect, it } from 'vitest';
import type { Fixture, Mounted } from '../../conformance/conformance.types.js';
import { checkFixture } from '../conformance-run.fake.js';

const fixture = (expectation: Fixture['expect']): Fixture => ({
  name: 'group/case',
  covers: ['text'],
  input: { kind: 'tree', root: { type: 'text', content: 'x' } },
  expect: expectation,
});

const showing =
  (text: string, unmounted: string[] = []) =>
  (): Mounted => ({ visibleText: () => text, unmount: () => void unmounted.push('unmounted') });

describe('checkFixture', () => {
  it('passes when everything expected is visible and nothing unwanted is', () => {
    expect(
      checkFixture({
        fixture: fixture({ text: ['a', 'b c'], absent: ['z'] }),
        mount: showing('a  b\nc d'),
      }),
    ).toEqual({ name: 'group/case', problems: [] });
  });

  it('names each string that is missing, quoting control characters so they cannot act', () => {
    const result = checkFixture({
      fixture: fixture({ text: ['a', 'b'], absent: ['\u001b'] }),
      mount: showing('a \u001b'),
    });

    expect(result.problems).toEqual(['missing: "b"', 'must not be visible: "\\u001b"']);
  });

  it('checks the order of what is visible', () => {
    const wanted = fixture({ text: ['a', 'b'], order: ['a', 'b'] });

    expect(checkFixture({ fixture: wanted, mount: showing('a b') }).problems).toEqual([]);
    expect(checkFixture({ fixture: wanted, mount: showing('b a') }).problems).toEqual([
      'out of order: "a", "b"',
    ]);
    expect(checkFixture({ fixture: wanted, mount: showing('a') }).problems).toEqual([
      'missing: "b"',
    ]);
    expect(
      checkFixture({ fixture: fixture({ text: [], order: ['a', 'b'] }), mount: showing('b') })
        .problems,
    ).toEqual(['missing: "a"']);
  });

  it('unmounts, also when what it asks of the UI throws, and does not swallow the throw', () => {
    const unmounted: string[] = [];
    const throws = (): Mounted => ({
      visibleText: () => {
        throw new Error('the UI failed');
      },
      unmount: () => void unmounted.push('unmounted'),
    });

    expect(() => checkFixture({ fixture: fixture({ text: ['a'] }), mount: throws })).toThrow(
      'the UI failed',
    );
    expect(unmounted).toEqual(['unmounted']);

    checkFixture({ fixture: fixture({ text: ['a'] }), mount: showing('a', unmounted) });

    expect(unmounted).toHaveLength(2);
  });
});
