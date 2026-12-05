import type { SgrFixture } from '../sgr.types.js';

/** One class of invisible character: `a<chars>b` must read `ab` (or `expected` when given). */
function between(params: { name: string; chars: string; expected?: string }): SgrFixture {
  const { name, chars, expected = 'ab' } = params;

  return { name, input: `a${chars}b`, mode: 'sgr', expected: [{ text: expected }] };
}

/**
 * Invisible and format characters the escape rule removes (every Cf but U+200C and U+200D, line
 * and paragraph separators, fillers, variation selectors supplement), what it keeps, and how a
 * lone surrogate reads. Plain JSON-serialisable data.
 */
export function sgrInvisibleFixtures(): SgrFixture[] {
  return [
    between({ name: 'tag characters', chars: '\u{e0041}\u{e0042}\u{e007f}\u{e0001}' }),
    between({ name: 'soft hyphen', chars: '\u00ad' }),
    between({ name: 'Mongolian vowel separator', chars: '\u180e' }),
    between({ name: 'invisible operators', chars: '\u2061\u2062\u2063\u2064' }),
    between({
      name: 'deprecated format characters',
      chars: '\u206a\u206b\u206c\u206d\u206e\u206f',
    }),
    between({ name: 'interlinear annotation', chars: '\ufff9\ufffa\ufffb' }),
    between({ name: 'Arabic number signs', chars: '\u0600\u0605\u06dd\u070f\u08e2' }),
    between({
      name: 'musical and shorthand format characters',
      chars: '\u{1d173}\u{1bca0}\u{13430}',
    }),
    between({ name: 'combining grapheme joiner', chars: '\u034f' }),
    between({ name: 'Hangul fillers', chars: '\u115f\u1160\u3164\uffa0' }),
    between({ name: 'line and paragraph separators', chars: '\u2028\u2029' }),
    between({ name: 'variation selectors supplement', chars: '\u{e0100}\u{e01ef}' }),
    between({ name: 'ZWJ and ZWNJ stay', chars: '\u200d\u200c', expected: 'a\u200d\u200cb' }),
    between({ name: 'VS16 stays', chars: '\ufe0f', expected: 'a\ufe0fb' }),
    between({ name: 'a lone high surrogate', chars: '\ud800', expected: 'a\ufffdb' }),
    between({ name: 'a lone low surrogate', chars: '\udc00', expected: 'a\ufffdb' }),
    between({ name: 'a surrogate pair stays', chars: '\ud83d\ude00', expected: 'a\u{1f600}b' }),
    between({
      name: 'a reversed pair is two lone surrogates',
      chars: '\udc00\ud800',
      expected: 'a\ufffd\ufffdb',
    }),
    {
      name: 'an emoji ZWJ sequence stays whole',
      input: '\u{1f469}\u200d\u{1f4bb}',
      mode: 'sgr',
      expected: [{ text: '\u{1f469}\u200d\u{1f4bb}' }],
    },
  ];
}
