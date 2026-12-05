import {
  MAX_SGR_PARAM_DIGITS,
  PLAIN_SGR_STYLE,
  SGR_EXTENDED_COLOUR_CODES,
  SGR_TONE_BY_CODE,
} from './sgr.constants.js';
import type { SgrStyle } from './sgr.types.js';
import type { ViewTone } from './view.types.js';

/** Whether two styles render the same. */
export function isSameSgrStyle(params: { a: SgrStyle; b: SgrStyle }): boolean {
  const { a, b } = params;

  return a.tone === b.tone && a.strong === b.strong && a.em === b.em;
}

/** An empty parameter is 0; anything but 1-5 digits (a `:` form, a huge number) is unknown (null). */
function parseSgrNumber(text: string): number | null {
  if (text === '') return 0;

  if (text.length > MAX_SGR_PARAM_DIGITS) return null;

  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);

    if (code < 0x30 || code > 0x39) return null;
  }

  return Number(text);
}

/** How many parameters follow 38/48/58 as its arguments: `5;n` is 2, `2;r;g;b` is 4. */
function extendedColourArgCount(selector: string | undefined): number {
  if (selector === '5') return 2;

  if (selector === '2') return 4;

  return 0;
}

function applySgrCode(params: { style: SgrStyle; code: number }): SgrStyle {
  const { style, code } = params;

  switch (code) {
    case 0:
      return PLAIN_SGR_STYLE;
    case 1:
      return { ...style, strong: true };
    case 3:
      return { ...style, em: true };
    case 22:
      return { ...style, strong: false };
    case 23:
      return { ...style, em: false };

    default: {
      const tone = (SGR_TONE_BY_CODE as Readonly<Record<string, ViewTone>>)[String(code)];

      return tone === undefined ? style : { ...style, tone };
    }
  }
}

/**
 * The style after an SGR whose parameter text is `text` (digits, `;` and `:` only). Parameters
 * that are unknown change nothing; extended colours consume their arguments.
 */
export function applySgrParams(params: { style: SgrStyle; text: string }): SgrStyle {
  const { text } = params;
  const parts = text.split(';');
  let style = params.style;
  let index = 0;

  while (index < parts.length) {
    const code = parseSgrNumber(parts[index] ?? '');

    index += 1;

    if (code === null) continue;

    if ((SGR_EXTENDED_COLOUR_CODES as readonly number[]).includes(code)) {
      index += extendedColourArgCount(parts[index]);
      continue;
    }

    style = applySgrCode({ style, code });
  }

  return style;
}
