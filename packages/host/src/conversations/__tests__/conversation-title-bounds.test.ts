import { MAX_CONVERSATION_TITLE_CHARS } from '@sheavly/protocol/server/server.constants';
import { describe, expect, it } from 'vitest';
import { TITLE_LINE_CHARS, TITLE_SCAN_CHARS } from '../conversations.constants.js';
import { conversationTitleOf } from '../conversation-title.utils.js';

const CAP = MAX_CONVERSATION_TITLE_CHARS;
const TEN_MEGABYTES = 10 * 1024 * 1024;

describe('a title and the characters that draw nothing', () => {
  it('falls through to the next line when the first has only such characters', () => {
    for (const invisible of ['\u1160', '\u034f', '\ufe00\ufe0f', '\u180e', '\u3164\u115f']) {
      expect(conversationTitleOf(`${invisible}\nreal line`)).toBe('real line');
      expect(conversationTitleOf(invisible)).toBeUndefined();
    }
  });

  it('keeps an emoji, and may drop its variation selector', () => {
    expect(conversationTitleOf('ship it 🚀 now')).toBe('ship it 🚀 now');
    expect(conversationTitleOf('love ❤\ufe0f this')).toBe('love ❤ this');
  });
});

describe('the work a title takes from a huge prompt', () => {
  it('is bounded for a 10 MB single line, and still a title', () => {
    expect(conversationTitleOf('word '.repeat(TEN_MEGABYTES / 5))).toHaveLength(CAP - 1);
  });

  it('is bounded for a 10 MB prompt of blank lines, which has no title', () => {
    expect(conversationTitleOf('\n'.repeat(TEN_MEGABYTES))).toBeUndefined();
    expect(conversationTitleOf(`${' \n'.repeat(TEN_MEGABYTES / 2)}late text`)).toBeUndefined();
  });

  it('still cuts at the cap a title that follows 4,090 characters of text', () => {
    const typed = `${'a '.repeat(2045)}and then more words after it`;
    const title = conversationTitleOf(typed) ?? '';

    expect(title.length).toBeLessThanOrEqual(CAP);
    expect(title.startsWith('a a a')).toBe(true);
  });

  it('finds a first real line that starts inside the scanned part', () => {
    expect(conversationTitleOf(`${'\n'.repeat(TITLE_SCAN_CHARS - 10)}found`)).toBe('found');
  });

  it('leaves no half of a pair or of an escape sequence where it cuts', () => {
    // The emoji straddles the line cap: its first unit stays, and the cleaner drops it.
    const atLineCap = `${'x'.repeat(TITLE_LINE_CHARS - 1)}🚀`;
    const atScanCap = `${'\n'.repeat(TITLE_SCAN_CHARS - 1)}🚀`;

    expect(conversationTitleOf(atLineCap)).toBe('x'.repeat(CAP));
    expect(conversationTitleOf(atScanCap)).toBeUndefined();
    expect(conversationTitleOf(`${'x'.repeat(TITLE_LINE_CHARS - 1)}\u001b[31`)).toBe(
      'x'.repeat(CAP),
    );
  });
});
