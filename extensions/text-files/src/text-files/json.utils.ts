import { invalidAttachment } from './invalid.utils.js';
import { createJsonScanner } from './json-scan.utils.js';
import {
  BYTE_QUOTE,
  JSON_LEFT_BRACE,
  JSON_LEFT_BRACKET,
  JSON_LITERALS,
  MAX_JSON_DEPTH,
} from './text-files.constants.js';
import type { JsonScan, TextFileFacts } from './text-files.types.js';

/** The refusal of a scan that did not end `valid`; `where` names the file or the line, and the file's own words are never repeated. */
export function jsonRefusal(params: { scan: JsonScan; where: string }): Error | undefined {
  const { scan, where } = params;

  if (scan === 'too_deep') {
    return invalidAttachment({
      message: `${where} nests deeper than ${String(MAX_JSON_DEPTH)} levels.`,
    });
  }

  return scan === 'invalid'
    ? invalidAttachment({ message: `${where} is not valid JSON.` })
    : undefined;
}

/** What kind of value a valid document is, from its first byte. */
function kindOf(byte: number): 'array' | 'object' | 'null' | 'string' | 'boolean' | 'number' {
  if (byte === JSON_LEFT_BRACKET) return 'array';

  if (byte === JSON_LEFT_BRACE) return 'object';

  if (byte === BYTE_QUOTE) return 'string';

  const literal = JSON_LITERALS[byte];

  if (literal === undefined) return 'number';

  return literal === 'null' ? 'null' : 'boolean';
}

/**
 * What a JSON document is, and how many entries its top level holds (items or members, counted as
 * written, so a repeated key counts each time). The document is checked by a scan that builds no
 * value, so a file of millions of tiny containers costs time and no memory.
 *
 * @throws AttachmentError `invalid_attachment` for a document that is not JSON or nests too deep.
 */
export function jsonFacts(bytes: Uint8Array): TextFileFacts {
  const scanner = createJsonScanner();
  const scan = scanner.scan({ bytes, start: 0, end: bytes.length });
  const refusal = jsonRefusal({ scan, where: 'The file' });

  if (refusal) throw refusal;

  const json = kindOf(scanner.firstByte());

  return json === 'array' || json === 'object' ? { json, entries: scanner.entries() } : { json };
}
