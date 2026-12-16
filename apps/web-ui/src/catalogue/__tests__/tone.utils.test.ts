import { describe, expect, it } from 'vitest';
import { TONES } from '@sheavly/protocol/view/view.constants';
import { toneOf, toneWord } from '../tone.utils.js';

describe('the tone a component is drawn in is one of the protocol’s seven words', () => {
  it.each(TONES)('draws %s as itself', (tone) => {
    expect(toneOf(tone)).toBe(tone);
  });

  it.each([
    ['nothing', undefined],
    ['an empty string', ''],
    ['a word that is not a tone', 'red'],
    ['a tone in upper case', 'DANGER'],
    ['a tone with a space', 'danger '],
    ['markup', '"><script>alert(1)</script>'],
    ['a number', 3],
    ['an object', { tone: 'danger' }],
  ])('draws %s as neutral', (_name, value) => {
    expect(toneOf(value)).toBe('neutral');
  });
});

describe('a tone that means something is also said in a word, so colour is never the only signal', () => {
  it.each(['info', 'success', 'warning', 'danger'] as const)('says %s in a word', (tone) => {
    expect(toneWord(tone)).toBe(tone);
  });

  it.each(['neutral', 'muted', 'accent'] as const)(
    'says nothing for %s, which means no more than its text',
    (tone) => {
      expect(toneWord(tone)).toBeUndefined();
    },
  );
});
