import { describe, expect, it } from 'vitest';
import { hasTopLevelAlternation } from '../form-zod-pattern.utils.js';

describe('hasTopLevelAlternation', () => {
  it.each(['a|b', '(a)|b', 'a(b)|c', '[a]|b', 'a|'])('finds one in %s', (source) => {
    expect(hasTopLevelAlternation(source)).toBe(true);
  });

  it.each(['ab', '(?:a|b)', '(a(b|c))d', '[a|b]', '[\\]|]', 'a\\|b', '\\\\(a|b)'])(
    'finds none in %s',
    (source) => {
      expect(hasTopLevelAlternation(source)).toBe(false);
    },
  );
});
