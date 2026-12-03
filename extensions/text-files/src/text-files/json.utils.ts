import { invalidAttachment } from './invalid.utils.js';
import { MAX_JSON_DEPTH } from './text-files.constants.js';
import type { TextFileFacts } from './text-files.types.js';

/** The index after the string that opens at `start` (the text's length when it is never closed). */
function endOfString(params: { text: string; start: number }): number {
  const { text, start } = params;
  let index = start + 1;

  while (index < text.length) {
    const char = text[index];

    if (char === '"') return index + 1;

    // A backslash takes the next character with it, so an escaped quote does not close the string.
    index += char === '\\' ? 2 : 1;
  }

  return text.length;
}

/**
 * Whether the brackets of `text` nest deeper than `MAX_JSON_DEPTH`, read in one pass that skips
 * strings and stops at the first excess. It runs before `JSON.parse`, so a depth bomb is refused
 * without building the value.
 */
function exceedsJsonDepth(text: string): boolean {
  let depth = 0;
  let index = 0;

  while (index < text.length) {
    const char = text[index];

    if (char === '"') {
      index = endOfString({ text, start: index });
      continue;
    }

    if (char === '[' || char === '{') depth += 1;
    else if (char === ']' || char === '}') depth -= 1;

    if (depth > MAX_JSON_DEPTH) return true;

    index += 1;
  }

  return false;
}

/** The value `text` holds; the file's own words are never repeated in the refusal. */
export function parseJson(params: { text: string; where: string }): unknown {
  const { text, where } = params;

  if (exceedsJsonDepth(text)) {
    throw invalidAttachment({
      message: `${where} nests deeper than ${String(MAX_JSON_DEPTH)} levels.`,
    });
  }

  try {
    return JSON.parse(text);
  } catch (caughtError) {
    throw invalidAttachment({ message: `${where} is not valid JSON.`, cause: caughtError });
  }
}

/** What a JSON document is, and how many entries its top level holds (keys or items). */
export function jsonFacts(text: string): TextFileFacts {
  const value = parseJson({ text, where: 'The file' });

  if (Array.isArray(value)) return { json: 'array', entries: value.length };

  if (value === null) return { json: 'null' };

  if (typeof value === 'object') return { json: 'object', entries: Object.keys(value).length };

  return { json: typeof value };
}
