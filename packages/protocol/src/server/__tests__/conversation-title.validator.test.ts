import { describe, expect, it } from 'vitest';
import { MAX_CONVERSATION_TITLE_CHARS } from '../server.constants.js';
import { conversationTitleSchema } from '../server.validator.js';

const CAP = MAX_CONVERSATION_TITLE_CHARS;
const SECRET = 'hunter2-token';

describe('conversationTitleSchema accepts', () => {
  it('a normal title', () => {
    expect(conversationTitleSchema.parse('Fix the login bug')).toBe('Fix the login bug');
  });

  it('a title of exactly the cap in code points, though that is more UTF-16 units', () => {
    const emoji = '🚀'.repeat(CAP);

    expect(emoji.length).toBe(CAP * 2);
    expect(conversationTitleSchema.parse(emoji)).toBe(emoji);
  });

  it('leading and trailing spaces, as given', () => {
    expect(conversationTitleSchema.parse('  padded  ')).toBe('  padded  ');
  });
});

describe('conversationTitleSchema refuses', () => {
  const refused: [string, unknown][] = [
    ['a newline', `${SECRET}\nsecond`],
    ['a carriage return', `${SECRET}\rsecond`],
    ['a line separator', `${SECRET}\u2028second`],
    ['a paragraph separator', `${SECRET}\u2029second`],
    ['a next-line character', `${SECRET}\u0085second`],
    ['an escape sequence', `${SECRET}\u001b[31mred`],
    ['a control character', `${SECRET}\u0007`],
    ['a bidi override', `${SECRET}\u202e`],
    ['a zero-width space', `${SECRET}\u200b`],
    ['a Hangul filler on its own', '\u1160'],
    ['a combining grapheme joiner on its own', '\u034f'],
    ['variation selectors on their own', '\ufe0f\ufe0e'],
    ['a variation selector inside text', `${SECRET}\ufe0f`],
    ['U+180E inside text', `${SECRET}\u180e`],
    ['only spaces', '   \t '],
    ['an empty title', ''],
    ['a title over the cap in code points', `${SECRET}${'x'.repeat(CAP)}`],
    ['a title of the cap plus one emoji', '🚀'.repeat(CAP + 1)],
    ['a number', 7],
    ['nothing', undefined],
  ];

  it.each(refused)('%s', (_name, title) => {
    expect(conversationTitleSchema.safeParse(title).success).toBe(false);
  });

  it('with messages that never repeat the title', () => {
    for (const [, title] of refused) {
      const result = conversationTitleSchema.safeParse(title);

      if (result.success) throw new Error('A title that should be refused was accepted');

      expect(JSON.stringify(result.error.issues)).not.toContain(SECRET);
    }
  });

  it.each([
    ['10,000 characters', `${SECRET}${'x'.repeat(10_000)}`],
    ['161 UTF-16 units', `${SECRET}${'x'.repeat(CAP * 2 + 1 - SECRET.length)}`],
  ])('%s with exactly one issue that holds no part of the title', (_name, title) => {
    const result = conversationTitleSchema.safeParse(title);

    expect(result.error?.issues).toHaveLength(1);
    expect(JSON.stringify(result.error?.issues)).not.toContain('hunter');
    expect(JSON.stringify(result.error?.issues)).not.toContain('xxx');
  });

  it('with a message that names the cap', () => {
    const result = conversationTitleSchema.safeParse('x'.repeat(CAP + 1));

    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      `must be at most ${String(CAP)} characters`,
    );
  });
});
