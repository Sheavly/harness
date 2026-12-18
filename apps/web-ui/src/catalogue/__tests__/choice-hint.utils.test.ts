import { describe, expect, it } from 'vitest';
import { multipleHintOf } from '../choice-hint.utils.js';

describe('a choice that takes several options says how many in plain words', () => {
  it.each([
    [{}, 'choose any number'],
    [{ min: 1 }, 'choose at least 1'],
    [{ max: 3 }, 'choose at most 3'],
    [{ min: 1, max: 2 }, 'choose at least 1, at most 2'],
  ])('says %j as %s', (multiple, hint) => {
    expect(multipleHintOf(multiple)).toBe(hint);
  });
});
