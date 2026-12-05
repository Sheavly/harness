import { BACKSLASH_CODE as BACKSLASH, BEL_CODE as BEL, ESC_CODE as ESC } from './sgr.constants.js';
import type { SgrEscape } from './sgr.types.js';

function isParamByte(code: number): boolean {
  return code >= 0x30 && code <= 0x3f;
}

function isIntermediateByte(code: number): boolean {
  return code >= 0x20 && code <= 0x2f;
}

/** Only digits, `;` and `:` make a CSI ending in `m` an SGR. */
function isSgrParamText(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    const isDigit = code >= 0x30 && code <= 0x39;

    if (!isDigit && code !== 0x3b && code !== 0x3a) return false;
  }

  return true;
}

/** `start` is the index after `ESC [`. */
function parseCsi(params: { line: string; start: number }): SgrEscape {
  const { line, start } = params;
  let paramEnd = start;

  while (paramEnd < line.length && isParamByte(line.charCodeAt(paramEnd))) paramEnd += 1;

  let finalAt = paramEnd;

  while (finalAt < line.length && isIntermediateByte(line.charCodeAt(finalAt))) finalAt += 1;

  if (finalAt >= line.length) return { next: line.length, params: null };

  const final = line.charCodeAt(finalAt);

  // A byte that cannot continue a CSI aborts it; that byte is then handled as ordinary text.
  if (final < 0x40 || final > 0x7e) return { next: finalAt, params: null };

  const paramText = line.slice(start, paramEnd);
  const isSgr = final === 0x6d && finalAt === paramEnd && isSgrParamText(paramText);

  return { next: finalAt + 1, params: isSgr ? paramText : null };
}

/**
 * `start` is the index after the introducer of an OSC/DCS/SOS/PM/APC string. An ESC not followed
 * by `\` aborts the string and starts a new escape.
 */
function parseControlString(params: {
  line: string;
  start: number;
  endsAtBel: boolean;
}): SgrEscape {
  const { line, start, endsAtBel } = params;

  for (let index = start; index < line.length; index += 1) {
    const code = line.charCodeAt(index);

    if (code === BEL && endsAtBel) return { next: index + 1, params: null };

    if (code === ESC) {
      const isTerminator = line.charCodeAt(index + 1) === BACKSLASH;

      return { next: isTerminator ? index + 2 : index, params: null };
    }
  }

  return { next: line.length, params: null };
}

/** ESC, intermediate bytes, then a final byte 0x30-0x7E; without one only the ESC part goes. */
function parseSimpleEscape(params: { line: string; start: number }): SgrEscape {
  const { line, start } = params;
  let index = start;

  while (index < line.length && isIntermediateByte(line.charCodeAt(index))) index += 1;

  const code = index < line.length ? line.charCodeAt(index) : -1;
  const hasFinal = code >= 0x30 && code <= 0x7e;

  return { next: hasFinal ? index + 1 : index, params: null };
}

/**
 * Reads the escape sequence whose ESC is at `start`, in one forward pass. Never throws. `params`
 * is the parameter text when it is an SGR, else null.
 */
export function parseEscape(params: { line: string; start: number }): SgrEscape {
  const { line, start } = params;
  const afterEsc = start + 1;

  if (afterEsc >= line.length) return { next: line.length, params: null };

  switch (line[afterEsc]) {
    case '[':
      return parseCsi({ line, start: afterEsc + 1 });
    case ']':
      return parseControlString({ line, start: afterEsc + 1, endsAtBel: true });
    case 'P':
    case 'X':
    case '^':
    case '_':
      return parseControlString({ line, start: afterEsc + 1, endsAtBel: false });
    default:
      return parseSimpleEscape({ line, start: afterEsc });
  }
}
