import { describe, expect, it } from 'vitest';
import { compilePattern, isUsablePattern } from '../field-pattern.utils.js';

/** Every pattern the review found to freeze a host, and the shapes the grammar closes. */
const hostile = [
  '(.*a){20}',
  '(a+){1,1000}b',
  '(a|a){1,40}b',
  '(?:a+){2,50}b',
  '(a{1,30}){1,30}b',
  'a*a*a*a*a*a*b',
  '(a*){1,30}b',
  '(?:a*){0,30}b',
  '(?:a|aa){1,40}b',
  '(?:a+){1,40}$',
  '(?:.*){10}x',
  '.*.*.*.*.*.*.*.*x',
  'a*a*a*a*b',
  '(a+)+b',
  '(a*)*',
  '(a|aa)+',
  '(a+|b)*c',
  '(\\d+)*b',
  '(a+){2,}b',
  '(?=(a+)+b)a',
  '(a+)\\1b',
];

/** Realistic patterns a form author writes. */
const realistic = [
  '[A-Za-z_][A-Za-z0-9_]*',
  '[a-z][a-z0-9\\-]{0,62}',
  '[A-Z]{2}[0-9]{4}',
  'v?\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}',
  '#[0-9a-fA-F]{6}',
  '#?[0-9a-f]{3,6}',
  '[a-z0-9\\-]+',
  '\\d{4}-\\d{2}-\\d{2}',
  '\\d{2}:\\d{2}',
  '\\+?\\d{6,15}',
  '[A-Z]{3}-\\d{3,6}',
  '[a-f0-9]{8}',
  '[a-f0-9]{40}',
  '(foo|bar|baz)',
  '(dev|staging|prod)-[a-z]{2,8}',
  '[\\p{L} ]{1,60}',
  '\\p{Lu}\\p{Ll}+',
  '[^\\s@]+',
  '[a-z]{2,10}\\.[a-z]{2,4}',
  '\\d{5}-\\d{4}',
  'https?://[a-z0-9.\\-]+',
  '[0-9]{3}-[0-9]{4}',
  '[a-z]+-[a-z]{1,9}',
  '(?:ab){1,5}c',
  '.{1,80}',
  '[\\w.\\-]+',
  '[[a-z]--[aeiou]]+',
];

/** Shapes at the edge of the grammar's budget: the slowest ones it still accepts. */
const edge = [
  'a{0,99}a{0,99}a*b',
  '.*.{0,99}.{0,99}x',
  'a{0,9}a{0,9}a{0,9}a{0,9}a*b',
  '(a|a|a|a|a|a|a|a)(a|a|a|a|a|a|a|a)(a|a|a|a|a|a|a|a)a*b',
  'a?a?a?a?a?a?a?a*b',
  '[\\w.]*[\\w.]?[\\w.]{0,99}b',
];

/** The inputs a pattern is run against: 2,000 characters, all matching, nearly matching, separated. */
function adversarialInputs(): string[] {
  const size = 2000;

  return [
    'a'.repeat(size),
    `${'a'.repeat(size - 1)}!`,
    `${'a'.repeat(size - 1)}\n`,
    '1'.repeat(size),
    'a-'.repeat(size / 2),
    'a.'.repeat(size / 2),
    ' '.repeat(size),
    '-'.repeat(size),
    'ab'.repeat(size / 2),
    `${'1.'.repeat(size / 2 - 1)}1!`,
    '😀'.repeat(size / 2),
  ];
}

/** Far above the worst measured time (about 0.1 s); a regression is orders of magnitude over it. */
const GENEROUS_MS = 3000;

describe('the pattern grammar refuses what the review froze a host with', () => {
  it.each(hostile)('refuses %s', (source) => {
    expect(isUsablePattern(source)).toBe(false);
  });
});

describe('the pattern grammar takes the patterns forms really use', () => {
  it.each(realistic)('accepts %s', (source) => {
    expect(isUsablePattern(source)).toBe(true);
  });

  it('keeps the whole-value anchoring for every accepted pattern', () => {
    expect(compilePattern('[A-Z]{2}[0-9]{4}')?.test('AB1234')).toBe(true);
    expect(compilePattern('[A-Z]{2}[0-9]{4}')?.test('AB12345')).toBe(false);
    expect(compilePattern('(dev|prod)-x')?.test('dev-xx')).toBe(false);
  });
});

describe('the pattern grammar rules, one by one', () => {
  it('allows at most one unbounded quantifier, on a single atom', () => {
    expect(isUsablePattern('a+')).toBe(true);
    expect(isUsablePattern('\\d{3,}')).toBe(true);
    expect(isUsablePattern('a+b+')).toBe(false);
    expect(isUsablePattern('a*[b-c]{2,}')).toBe(false);
    expect(isUsablePattern('(ab)+')).toBe(false);
    expect(isUsablePattern('(ab){2,}')).toBe(false);
  });

  it('refuses look-around, backreferences and named groups', () => {
    for (const source of ['(?=a)a', '(?!a)b', '(?<=a)b', '(?<!a)b', '(a)\\1', '(?<n>a)\\k<n>']) {
      expect(isUsablePattern(source)).toBe(false);
    }

    expect(isUsablePattern('(?<n>a)')).toBe(false);
  });

  it('refuses a quantifier on a group that holds a quantifier or an alternation', () => {
    expect(isUsablePattern('(a|b){3}')).toBe(false);
    expect(isUsablePattern('(a+){2}')).toBe(false);
    expect(isUsablePattern('(a?){2}')).toBe(false);
    expect(isUsablePattern('((a|b)c){2}')).toBe(false);
    expect(isUsablePattern('((ab)c){2}')).toBe(true);
    expect(isUsablePattern('(ab){2}')).toBe(true);
    expect(isUsablePattern('(a|b)c')).toBe(true);
  });

  it('caps a bounded repeat at 100', () => {
    expect(isUsablePattern('a{100}')).toBe(true);
    expect(isUsablePattern('a{0,100}')).toBe(true);
    expect(isUsablePattern('a{101}')).toBe(false);
    expect(isUsablePattern('a{0,101}')).toBe(false);
    expect(isUsablePattern('a{1234567}')).toBe(false);
  });

  it('caps the quantifiers of a pattern at 8, lazy markers not counted', () => {
    expect(isUsablePattern('a?b?c?d?e?f?g?h?')).toBe(true);
    expect(isUsablePattern('a?b?c?d?e?f?g?h?i?')).toBe(false);
    expect(isUsablePattern('a+?')).toBe(true);
    expect(isUsablePattern('a??b??c??d??e??f??g??h??')).toBe(true);
  });

  it('caps the alternatives of a group at 8', () => {
    expect(isUsablePattern('a|b|c|d|e|f|g|h')).toBe(true);
    expect(isUsablePattern('a|b|c|d|e|f|g|h|i')).toBe(false);
    expect(isUsablePattern('(a|b|c|d|e|f|g|h|i)')).toBe(false);
  });

  it('caps the product of the choices of every quantifier and alternation', () => {
    expect(isUsablePattern('a{0,99}a{0,99}')).toBe(true);
    expect(isUsablePattern('a{0,99}a{0,99}a{0,1}')).toBe(false);
    expect(isUsablePattern('(a|b|c|d|e|f|g|h)(a|b|c|d|e|f|g|h)(a|b|c|d|e|f|g|h)')).toBe(true);
    expect(isUsablePattern('(a|b|c|d|e|f|g|h)'.repeat(5))).toBe(false);
  });

  it('refuses class strings and properties of strings, which can match a text in several ways', () => {
    expect(isUsablePattern('[\\q{a|aa}]*')).toBe(false);
    expect(isUsablePattern('\\p{RGI_Emoji}+')).toBe(false);
    expect(isUsablePattern('[\\p{Emoji_Keycap_Sequence}]+')).toBe(false);
    expect(isUsablePattern('\\p{Lu}+')).toBe(true);
    expect(isUsablePattern('\\u{1F600}+')).toBe(true);
  });

  it('reads classes and escapes as one atom, whatever they hold', () => {
    expect(isUsablePattern('[\\+\\*\\?\\{\\}\\|\\(\\)]+')).toBe(true);
    expect(isUsablePattern('[a-z0-9-]+')).toBe(false);
    expect(isUsablePattern('[\\]+*]+')).toBe(true);
    expect(isUsablePattern('\\++\\*')).toBe(true);
    expect(isUsablePattern('[[a-z]--[aeiou]]+')).toBe(true);
  });
});

describe('matching an accepted pattern is bounded by the input, measured', () => {
  const inputs = adversarialInputs();

  it.each([...realistic, ...edge])(
    'finishes %s on every adversarial 2,000-character input',
    (source) => {
      const pattern = compilePattern(source);

      expect(pattern).toBeDefined();
      expect(isUsablePattern(source)).toBe(true);

      for (const input of inputs) {
        const start = performance.now();

        pattern?.test(input);

        expect(performance.now() - start).toBeLessThan(GENEROUS_MS);
      }
    },
  );
});
