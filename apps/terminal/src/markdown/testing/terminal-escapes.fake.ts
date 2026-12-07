const ESC = '\u001b';

/** Where the SGR sequence (`ESC [ digits ; m`) that starts at `start` ends, or -1 if none starts there. */
function sgrEnd(params: { text: string; start: number }): number {
  const { text, start } = params;

  if (text.charAt(start) !== ESC || text.charAt(start + 1) !== '[') return -1;

  let index = start + 2;

  while (/[\d;]/.test(text.charAt(index))) index += 1;

  return text.charAt(index) === 'm' ? index + 1 : -1;
}

/**
 * `text` without its SGR (colour and style) sequences, or without those whose parameters `drop`
 * says to drop (`'1'`, `'22'`, `'90'`, `'3;4'`): the text a style-less terminal would show.
 */
export function withoutSgr(params: { text: string; drop?: (codes: string) => boolean }): string {
  const { text, drop = () => true } = params;
  let result = '';
  let index = 0;

  while (index < text.length) {
    const end = sgrEnd({ text, start: index });
    const codes = end < 0 ? '' : text.slice(index + 2, end - 1);

    if (end >= 0 && drop(codes)) {
      index = end;
    } else {
      result += text.charAt(index);
      index += 1;
    }
  }

  return result;
}

/** The parameters of every SGR sequence in `text`, in order: `'1'`, `'22'`, `'90'`... */
export function sgrCodes(text: string): string[] {
  const codes: string[] = [];

  for (let index = 0; index < text.length; index++) {
    const end = sgrEnd({ text, start: index });

    if (end >= 0) codes.push(text.slice(index + 2, end - 1));
  }

  return codes;
}

/** The control, C1 and bidirectional characters left in `text`, newlines aside: what must never reach a terminal. */
export function strayControls(text: string): string[] {
  const found: string[] = [];

  for (const character of text) {
    const code = character.codePointAt(0) ?? 0;
    const stray =
      (code < 32 && code !== 10) ||
      (code >= 127 && code <= 159) ||
      (code >= 0x200b && code <= 0x200f) ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069);

    if (stray) found.push(character);
  }

  return found;
}
