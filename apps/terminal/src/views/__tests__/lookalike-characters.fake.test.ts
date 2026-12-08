import { describe, expect, it } from 'vitest';
import {
  LOOKALIKE_PAYLOADS,
  linkedUrls,
  strayLookalikes,
} from '../testing/lookalike-characters.fake.js';

describe('the lookalike oracle', () => {
  it('finds nothing in ordinary text, accents, emoji and the two presentation selectors', () => {
    for (const text of [
      'plain text',
      'cafe\u0301 \u00E9',
      'हिन्दी',
      '❤\uFE0F ❤\uFE0E 👍🏽',
      '日本語',
    ]) {
      expect(strayLookalikes(text), text).toEqual([]);
    }
  });

  it('finds every payload, each in its own class', () => {
    for (const [name, payload] of Object.entries(LOOKALIKE_PAYLOADS)) {
      expect(strayLookalikes(payload), name).not.toEqual([]);
    }
  });

  it('names the character and counts a run of marks once', () => {
    expect(strayLookalikes('a\u3164b\u3164')).toEqual(['U+3164']);
    expect(strayLookalikes('a\u0301\u0302\u0303\u0304')).toEqual(['marks>2']);
    expect(strayLookalikes('a\u0301\u0302')).toEqual([]);
    expect(strayLookalikes('a👍\u{1F3FD}\u{1F3FD}\u{1F3FD}')).toEqual(['marks>2']);
    expect(strayLookalikes('\u1100\u1161\u1161\u1161')).toEqual(['marks>2']);
    expect(strayLookalikes('\u1100\u1161\u11A8')).toEqual([]);
    expect(strayLookalikes('a\u00A0\u{F0000}')).toEqual(['U+00A0', 'U+F0000']);
  });

  it('reads the URLs of the OSC 8 links of a frame', () => {
    const raw = '\u001b]8;;https://a.example/\u001b\\label\u001b]8;;\u001b\\';

    expect(linkedUrls(raw)).toEqual(['https://a.example/']);
    expect(linkedUrls('no link')).toEqual([]);
  });
});
