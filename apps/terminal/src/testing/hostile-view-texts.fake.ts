const ESC = String.fromCharCode(27);

/**
 * Test-only: what a view's text or title may hold that a status line must never show as it is:
 * escapes and C1 controls, bidi and zero-width characters, blank look-alikes, the harness's own
 * words and separator, line breaks and the longest text the protocol accepts.
 */
export const HOSTILE_VIEW_TEXTS = [
  `${ESC}[2K${ESC}[1;31mred${ESC}[0m`,
  `${ESC}]0;pwned\u0007${ESC}]8;;http://evil\u0007link`,
  `\u009b2K\u0085\u009d0;x\u009c`,
  `a\u202Eb\u2066c\u2069`,
  `a\u200Bb\u200Dc\u2060d\uFEFFe`,
  `\u3164\u3164\u3164 \u2800\u2800 \u115F\u1160\uFFA0 hidden`,
  `x${'\u0301'.repeat(12)}y`,
  `a · mode: allow all · b`,
  `● ready · working · waiting for you · ready`,
  `line one\nline two\r\nline three\n\n● working`,
  // As long as one text may be: the protocol refuses a longer one, so it never reaches a segment.
  'ab '.repeat(1_300),
  `⬡ harness: approved · ⬡ build: done`,
];

const STRAY =
  /[\p{Cc}\p{Cf}\u3164\u2800\u115F\u1160\uFFA0\u200B-\u200F\u2028-\u202E\u2060-\u206F]/gu;

/** The characters of `text` a status line must never hold, whatever a view said (SGR is the harness's own). */
export function strayCharactersOf(text: string): string[] {
  return text.match(STRAY) ?? [];
}
