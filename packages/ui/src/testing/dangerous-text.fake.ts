/** The code point ranges a terminal could act on, or that change how text reads, inclusive. */
function isDangerous(code: number): boolean {
  const ranges: [number, number][] = [
    [0x00, 0x08],
    [0x0b, 0x1f],
    [0x7f, 0x9f],
    [0xad, 0xad],
    [0x200b, 0x200b],
    [0x200e, 0x200f],
    [0x202a, 0x202e],
    [0x2060, 0x2069],
    [0xd800, 0xdfff],
    [0xfeff, 0xfeff],
    [0xe0000, 0xe007f],
  ];

  return ranges.some(([from, to]) => code >= from && code <= to);
}

/**
 * Whether `text` holds a character the SGR rule removes: a control (but TAB and, when
 * `allowNewline`, the line break), a C1 control, a bidi or invisible format character, a tag
 * character or a lone surrogate. A test of what reaches the wire uses it; it is not the rule.
 */
export function hasDangerousCharacter(params: { text: string; allowNewline?: boolean }): boolean {
  const { text, allowNewline = false } = params;

  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;

    if (isDangerous(code) || (code === 0x0a && !allowNewline)) return true;
  }

  return false;
}
