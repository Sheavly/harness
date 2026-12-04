// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import {
  MAX_CODE_POINT,
  REPLACEMENT_CHARACTER,
  XML_ENTITY_PATTERN,
  XML_NAMED_ENTITIES,
} from './spreadsheet.constants.ts';

/** The character a numeric reference stands for, or the replacement character when it is none XML allows. */
function characterOf(codePoint: number): string {
  const isWhitespace = codePoint === 0x9 || codePoint === 0xa || codePoint === 0xd;
  const isSurrogate = codePoint >= 0xd800 && codePoint <= 0xdfff;
  const isNonCharacter = codePoint === 0xfffe || codePoint === 0xffff;
  const isText =
    codePoint >= 0x20 && codePoint <= MAX_CODE_POINT && !isSurrogate && !isNonCharacter;

  return isWhitespace || isText ? String.fromCodePoint(codePoint) : REPLACEMENT_CHARACTER;
}

/**
 * The text of an XML node with its references decoded: the five predefined entities and numeric
 * character references, nothing else. A named entity that is not one of the five is left as the
 * file wrote it, never looked up: a document cannot define an entity here (a DOCTYPE is refused
 * by the scanner), so nothing expands and nothing grows.
 */
export function decodeXmlText(raw: string): string {
  if (!raw.includes('&')) return raw;

  return raw.replace(
    XML_ENTITY_PATTERN,
    (
      whole: string,
      hex: string | undefined,
      decimal: string | undefined,
      name: string | undefined,
    ) => {
      if (hex !== undefined) return characterOf(Number.parseInt(hex, 16));

      if (decimal !== undefined) return characterOf(Number.parseInt(decimal, 10));

      // Names are case-sensitive, and an own-property lookup: `&constructor;` finds nothing.
      const named = name !== undefined && Object.hasOwn(XML_NAMED_ENTITIES, name);

      return named ? (XML_NAMED_ENTITIES[name] ?? whole) : whole;
    },
  );
}
