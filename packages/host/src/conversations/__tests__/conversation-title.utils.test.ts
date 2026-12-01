import { SINGLE_LINE_PATTERN } from '@sheavly/protocol/node/node.constants';
import { MAX_CONVERSATION_TITLE_CHARS } from '@sheavly/protocol/server/server.constants';
import { describe, expect, it } from 'vitest';
import { conversationTitleOf, firstTypedText } from '../conversation-title.utils.js';

const CAP = MAX_CONVERSATION_TITLE_CHARS;
const ESC = '\u001b';

describe('a conversation title from what the user typed', () => {
  it('is the first line, however the lines end', () => {
    for (const lineEnd of ['\n', '\r\n', '\r', '\u2028', '\u2029', '\u0085']) {
      expect(conversationTitleOf(`Fix the build${lineEnd}and then the tests`)).toBe(
        'Fix the build',
      );
    }
  });

  it('skips lines with nothing in them, and takes the first real one', () => {
    expect(conversationTitleOf('   \n\t\n\n  Real line  \nsecond')).toBe('Real line');
    expect(conversationTitleOf(`${ESC}[0m\n\u200b\nthird`)).toBe('third');
  });

  it('removes escape sequences whole, not just the escape character', () => {
    expect(conversationTitleOf(`${ESC}[31mred${ESC}[0m`)).toBe('red');
    expect(conversationTitleOf(`a ${ESC}[1;32;4m b`)).toBe('a b');
    expect(conversationTitleOf(`${ESC}]0;window title\u0007visible`)).toBe('visible');
    expect(conversationTitleOf(`${ESC}]8;;https://example.com${ESC}\\link${ESC}]8;;${ESC}\\`)).toBe(
      'link',
    );
    expect(conversationTitleOf(`\u009b31mred\u009b0m and \u009d0;title\u0007plain`)).toBe(
      'red and plain',
    );
    expect(conversationTitleOf(`${ESC}cclear${ESC}(Bdone`)).toBe('cleardone');
  });

  it('drops an unterminated operating system command with the rest of its line', () => {
    expect(conversationTitleOf(`before ${ESC}]0;never ended`)).toBe('before');
  });

  it('removes bidi overrides, zero-width characters, tag characters and byte order marks', () => {
    expect(conversationTitleOf('ab\u202ecd\u2066ef')).toBe('abcdef');
    expect(conversationTitleOf('zero\u200bwidth\u200d\ufeffjoin')).toBe('zerowidthjoin');
    expect(conversationTitleOf('tag\u{e0041}\u{e0042}\u{e007f}ged')).toBe('tagged');
  });

  it('removes lone surrogates and private-use characters, and keeps a pair', () => {
    expect(conversationTitleOf('a\ud800b\udc00c\ue000d')).toBe('abcd');
    expect(conversationTitleOf('ok 🚀 go')).toBe('ok 🚀 go');
  });

  it('collapses every kind of white space to one space, and trims', () => {
    expect(conversationTitleOf('  a \t\u00a0 b\u3000c  ')).toBe('a b c');
    expect(conversationTitleOf('a\u200b \u200b b')).toBe('a b');
  });

  it('is undefined when nothing is left: empty, white space, control characters, fillers', () => {
    for (const typed of [
      '',
      ' \n\t ',
      '\u0000\u0007\u001b',
      `${ESC}[31m`,
      '\u200b\ufeff',
      '\u3164',
    ]) {
      expect(conversationTitleOf(typed)).toBeUndefined();
    }
  });

  it('keeps the title as it is when it is exactly the cap, and cuts one past it', () => {
    const exact = 'x'.repeat(CAP);

    expect(conversationTitleOf(exact)).toBe(exact);
    expect(conversationTitleOf(`${exact}y`)).toBe(exact);
    expect(conversationTitleOf(`${'a '.repeat(CAP / 2 - 1)}ab`)).toHaveLength(CAP);
  });

  it('cuts at the last space within the cap, so no word is split', () => {
    const words = Array.from({ length: 30 }, (_, index) => `word${String(index)}`).join(' ');
    const title = conversationTitleOf(words) ?? '';

    expect(title.length).toBeLessThanOrEqual(CAP);
    expect(words.startsWith(`${title} `)).toBe(true);
    expect(title.endsWith(' ')).toBe(false);
  });

  it('keeps a word that ends exactly at the cap, and drops the one that starts there', () => {
    const exact = `${'a'.repeat(CAP - 5)} four`;

    expect(conversationTitleOf(`${exact} more`)).toBe(exact);
    expect(conversationTitleOf(`${exact}more`)).toBe('a'.repeat(CAP - 5));
  });

  it('hard-cuts a first word that is longer than the cap', () => {
    expect(conversationTitleOf('y'.repeat(CAP * 3))).toBe('y'.repeat(CAP));
  });

  it('counts code points: it never cuts inside a surrogate pair', () => {
    const emoji = '🚀'.repeat(CAP + 5);
    const title = conversationTitleOf(emoji) ?? '';

    expect(Array.from(title)).toHaveLength(CAP);
    expect(title).toBe('🚀'.repeat(CAP));
    // A pair that straddles the cap in UTF-16 units: 79 letters then an emoji.
    expect(conversationTitleOf(`${'z'.repeat(CAP - 1)}🚀🚀`)).toBe(`${'z'.repeat(CAP - 1)}🚀`);
  });

  it('keeps CJK text, counted in characters', () => {
    expect(conversationTitleOf('修复登录页面的错误')).toBe('修复登录页面的错误');
    expect(Array.from(conversationTitleOf('日'.repeat(CAP + 10)) ?? '')).toHaveLength(CAP);
  });

  it('always gives one line the protocol accepts as a title, within the cap', () => {
    const typed = [
      `line one${ESC}[31m\r\nline two`,
      `\u202e${'w '.repeat(100)}`,
      '\ud800\ud800 broken',
      `${ESC}]0;x\u0007${'🚀 '.repeat(60)}`,
      'a\u2028b',
      '  \u0085 spaced  ',
    ];

    for (const text of typed) {
      const title = conversationTitleOf(text);

      expect(title).toBeDefined();
      expect(SINGLE_LINE_PATTERN.test(title ?? '')).toBe(true);
      expect(Array.from(title ?? '').length).toBeLessThanOrEqual(CAP);
      expect(title?.trim()).toBe(title);
    }
  });
});

describe('what the user typed in the first user message of a history', () => {
  const at = 1;

  it('is the text of the first user message, not an assistant one', () => {
    expect(
      firstTypedText([
        { role: 'assistant', content: 'hello', toolCalls: [], at },
        { role: 'user', content: 'the real first', at },
        { role: 'user', content: 'second', at },
      ]),
    ).toBe('the real first');
  });

  it('is what was typed when the message ran skills, never the expanded content', () => {
    expect(
      firstTypedText([
        {
          role: 'user',
          content: '[review]\nplease /review it',
          parts: [
            { type: 'text', text: 'please ' },
            { type: 'skill', name: 'review' },
          ],
          at,
        },
      ]),
    ).toBe('please /review');
  });

  it('is undefined when there is no user message', () => {
    expect(firstTypedText([])).toBeUndefined();
    expect(
      firstTypedText([{ role: 'assistant', content: 'hi', toolCalls: [], at }]),
    ).toBeUndefined();
  });
});
