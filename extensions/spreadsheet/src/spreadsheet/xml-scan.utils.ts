// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import {
  XML_BYTE_CLOSE_MARK,
  XML_BYTE_DECLARATION_MARK,
  XML_BYTE_DOUBLE_QUOTE,
  XML_BYTE_GT,
  XML_BYTE_INSTRUCTION_MARK,
  XML_BYTE_LT,
  XML_BYTE_SINGLE_QUOTE,
  XML_CDATA_END,
  XML_CDATA_START,
  XML_COMMENT_END,
  XML_COMMENT_START,
  XML_INSTRUCTION_END,
  XML_MAX_DEPTH,
  XML_MAX_TAG_BYTES,
  XML_MAX_TEXT_BYTES,
  WORKBOOK_MAX_SCANNED_BYTES,
  WORKBOOK_MAX_SCANNED_ITEMS,
} from './spreadsheet.constants.ts';
import type { XmlHandlers, XmlScanBudget, XmlScanEnd } from './spreadsheet.types.ts';
import { closeTagName, parseOpenTag } from './xml-tag.utils.ts';
import { decodeXmlText } from './xml-text.utils.ts';

/**
 * Whether the part is UTF-16 (a byte order mark, or NUL bytes, which UTF-8 XML never has): it
 * would be read as UTF-8 and show markup as garbage, so it is refused, never read wrongly.
 */
function isUtf16(data: Buffer): boolean {
  const first = data[0];
  const second = data[1];
  const bom = (first === 0xff && second === 0xfe) || (first === 0xfe && second === 0xff);

  return bom || data.includes(0);
}

/** Where the scan goes on, how deep it is, and whether it ends here (and how). */
type Step = { next: number; depth: number; end?: 'stopped' | 'refused' };

/** The text of `data` from `from` to `to`, cut to `XML_MAX_TEXT_BYTES` so one text node cannot fill memory. */
function slice(params: { data: Buffer; from: number; to: number }): string {
  const { data, from, to } = params;

  return data.toString('utf8', from, Math.min(to, from + XML_MAX_TEXT_BYTES));
}

/** The index of the `>` that ends the tag starting at `from`, quotes respected, within `XML_MAX_TAG_BYTES`; -1 for none. */
function tagEnd(params: { data: Buffer; from: number }): number {
  const { data, from } = params;
  const limit = Math.min(data.length, from + XML_MAX_TAG_BYTES);
  let quote = 0;

  for (let at = from; at < limit; at += 1) {
    const byte = data[at];

    if (quote !== 0) {
      if (byte === quote) quote = 0;
    } else if (byte === XML_BYTE_DOUBLE_QUOTE || byte === XML_BYTE_SINGLE_QUOTE) {
      quote = byte;
    } else if (byte === XML_BYTE_GT) {
      return at;
    }
  }

  return -1;
}

/** An opening tag told to the handler, or a refusal for nesting deeper than a workbook has. */
function openStep(params: {
  inside: string;
  next: number;
  depth: number;
  handlers: XmlHandlers;
}): Step {
  const { inside, next, depth, handlers } = params;
  const tag = parseOpenTag(inside);
  const deeper = tag.selfClosing ? depth : depth + 1;

  if (deeper > XML_MAX_DEPTH) return { next, depth, end: 'refused' };

  // A tag that closes itself is told as an open and a close, so a handler sees balanced events.
  const stop = handlers.onOpen(tag) || (tag.selfClosing && handlers.onClose(tag.name));

  return { next, depth: deeper, ...(stop && { end: 'stopped' as const }) };
}

/**
 * A tag, opening or closing: found by the `>` that ends it (a tag that never ends is refused), then
 * told to the handler.
 */
function readTag(params: { data: Buffer; at: number; depth: number; handlers: XmlHandlers }): Step {
  const { data, at, depth, handlers } = params;
  const closing = data[at + 1] === XML_BYTE_CLOSE_MARK;
  const from = closing ? at + 2 : at + 1;
  const end = tagEnd({ data, from });

  if (end < 0) return { next: at, depth, end: 'refused' };

  const inside = data.toString('utf8', from, end);

  if (!closing) return openStep({ inside, next: end + 1, depth, handlers });

  const stop = handlers.onClose(closeTagName(inside));

  return { next: end + 1, depth: Math.max(0, depth - 1), ...(stop && { end: 'stopped' as const }) };
}

/** What starts `<!`: a comment is skipped, CDATA is text, and anything else (a DOCTYPE, an ENTITY) is refused. */
function readDeclaration(params: {
  data: Buffer;
  at: number;
  depth: number;
  handlers: XmlHandlers;
}): Step {
  const { data, at, depth, handlers } = params;
  const refused: Step = { next: at, depth, end: 'refused' };

  if (data.toString('latin1', at + 1, at + 1 + XML_COMMENT_START.length) === XML_COMMENT_START) {
    const close = data.indexOf(XML_COMMENT_END, at + 1 + XML_COMMENT_START.length);

    return close < 0 ? refused : { next: close + XML_COMMENT_END.length, depth };
  }

  if (data.toString('latin1', at + 1, at + 1 + XML_CDATA_START.length) !== XML_CDATA_START) {
    return refused;
  }

  const from = at + 1 + XML_CDATA_START.length;
  const close = data.indexOf(XML_CDATA_END, from);

  if (close < 0) return refused;

  const stop = handlers.onText(slice({ data, from, to: close }));

  return { next: close + XML_CDATA_END.length, depth, ...(stop && { end: 'stopped' as const }) };
}

/** The markup that starts at the `<` at `at`: a closing tag, an instruction, a declaration, or an element. */
function readMarkup(params: {
  data: Buffer;
  at: number;
  depth: number;
  handlers: XmlHandlers;
}): Step {
  const { data, at, depth } = params;
  const mark = data[at + 1];

  if (mark === XML_BYTE_INSTRUCTION_MARK) {
    const close = data.indexOf(XML_INSTRUCTION_END, at + 2);

    return close < 0
      ? { next: at, depth, end: 'refused' }
      : { next: close + XML_INSTRUCTION_END.length, depth };
  }

  return mark === XML_BYTE_DECLARATION_MARK ? readDeclaration(params) : readTag(params);
}

/**
 * Reads XML from bytes as a stream of events, never building a tree, so what it holds is a few
 * bytes of position however large the document: the memory of a read is the caller's. It is built
 * to be fed hostile input and fails closed: a DOCTYPE or any declaration but a comment or CDATA
 * (so no entity is ever defined, and none can expand), nesting past `XML_MAX_DEPTH`, a tag longer
 * than `XML_MAX_TAG_BYTES` or that never ends, and a comment, instruction or CDATA that never ends
 * all end the scan as `refused`, as does a part that is UTF-16 (a byte order mark or NUL bytes).
 * A text node is cut to `XML_MAX_TEXT_BYTES`; at most
 * `XML_MAX_ATTRIBUTES` attributes of a tag are kept. Text is decoded as UTF-8 and its references as
 * `decodeXmlText` says. It does not check that tags match or that the document is well formed:
 * what it tells is what a reader that wants cells needs, and nothing it tells can grow. The work
 * is bounded too: `budget.items` counts every piece of markup visited (opening and closing tags,
 * comments, instructions, CDATA) whether a handler cares or not, `budget.bytes` the bytes passed;
 * past either the scan ends as `limit`, what came before it already told. What a scan used is
 * taken off `budget` (a fresh part's worth when none is given), so scans sharing one are bounded
 * together.
 */
export function scanXml(params: {
  data: Buffer;
  handlers: XmlHandlers;
  budget?: XmlScanBudget | undefined;
}): XmlScanEnd {
  const {
    data,
    handlers,
    budget = { items: WORKBOOK_MAX_SCANNED_ITEMS, bytes: WORKBOOK_MAX_SCANNED_BYTES },
  } = params;
  const result = scanWithin({ data, handlers, budget });

  budget.items -= result.items;
  budget.bytes -= result.position;

  return result;
}

/** The scan itself, up to what `budget` has left; `scanXml` spends it. */
function scanWithin(params: {
  data: Buffer;
  handlers: XmlHandlers;
  budget: XmlScanBudget;
}): XmlScanEnd {
  const { data, handlers, budget } = params;
  let position = 0;
  let depth = 0;
  let items = 0;

  if (isUtf16(data)) return { end: 'refused', position: 0, items };

  while (position < data.length) {
    // The work is bounded by what was visited, not by what a handler keeps: a flood of tags that
    // mean nothing costs as much as one that does, so it ends the scan the same way.
    if (position >= budget.bytes || items >= budget.items) {
      return { end: 'limit', position, items };
    }

    const lt = data.indexOf(XML_BYTE_LT, position);
    const textEnd = lt < 0 ? data.length : lt;

    if (textEnd > position) {
      const stop = handlers.onText(decodeXmlText(slice({ data, from: position, to: textEnd })));

      if (stop) return { end: 'stopped', position: textEnd, items };
    }

    if (lt < 0) break;

    const step = readMarkup({ data, at: lt, depth, handlers });

    items += 1;

    if (step.end) return { end: step.end, position: step.next, items };

    position = step.next;
    depth = step.depth;
  }

  return { end: 'done', position: data.length, items };
}
