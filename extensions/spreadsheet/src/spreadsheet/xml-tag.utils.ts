// Part of what the worker thread runs: see zip-directory.utils.ts for why it imports `.ts` siblings.
import { XML_MAX_ATTRIBUTES } from './spreadsheet.constants.ts';
import type { XmlTag } from './spreadsheet.types.ts';
import { decodeXmlText } from './xml-text.utils.ts';

function isSpace(character: string | undefined): boolean {
  return character === ' ' || character === '\t' || character === '\n' || character === '\r';
}

// Named once, so a tag does not allocate its predicates: a hostile file has millions of tags.
function isNotSpace(character: string): boolean {
  return !isSpace(character);
}

function isEqualsOrSpace(character: string): boolean {
  return character === '=' || isSpace(character);
}

/** The index of the first character from `from` that satisfies `stop`, or the end. */
function indexWhere(params: {
  text: string;
  from: number;
  stop: (character: string) => boolean;
}): number {
  const { text, from, stop } = params;
  let at = from;

  while (at < text.length && !stop(text.charAt(at))) at += 1;

  return at;
}

/** The local name of an element: what follows its namespace prefix (`x:row` is `row`). */
function localName(name: string): string {
  return name.slice(name.lastIndexOf(':') + 1);
}

/**
 * The attributes of a tag, as far as they are well formed: a name, `=`, a quoted value. Anything
 * else (a name without a value, an unquoted value) is skipped, never guessed, and at most
 * `XML_MAX_ATTRIBUTES` are kept. Linear in the tag's length: every step moves forward.
 */
function attributesOf(params: { inside: string; from: number }): Map<string, string> {
  const { inside, from } = params;
  const attributes = new Map<string, string>();
  let at = from;

  while (at < inside.length && attributes.size < XML_MAX_ATTRIBUTES) {
    at = indexWhere({ text: inside, from: at, stop: isNotSpace });

    const nameEnd = indexWhere({ text: inside, from: at, stop: isEqualsOrSpace });
    const name = inside.slice(at, nameEnd);
    const equals = indexWhere({ text: inside, from: nameEnd, stop: isNotSpace });

    if (inside.charAt(equals) !== '=') {
      at = Math.max(nameEnd, at + 1);
      continue;
    }

    const quoteAt = indexWhere({ text: inside, from: equals + 1, stop: isNotSpace });
    const quote = inside.charAt(quoteAt);

    if (quote !== '"' && quote !== "'") {
      at = indexWhere({ text: inside, from: quoteAt, stop: isSpace });
      continue;
    }

    const close = inside.indexOf(quote, quoteAt + 1);

    if (close < 0) break;

    if (name !== '') attributes.set(name, decodeXmlText(inside.slice(quoteAt + 1, close)));

    at = close + 1;
  }

  return attributes;
}

/** An opening tag from what lies between `<` and `>`. */
export function parseOpenTag(inside: string): XmlTag {
  const selfClosing = inside.endsWith('/');
  const body = selfClosing ? inside.slice(0, -1) : inside;
  const nameEnd = indexWhere({ text: body, from: 0, stop: isSpace });

  return {
    name: localName(body.slice(0, nameEnd)),
    attributes: attributesOf({ inside: body, from: nameEnd }),
    selfClosing,
  };
}

/** The local name of a closing tag from what lies between `</` and `>`. */
export function closeTagName(inside: string): string {
  return localName(inside.trim());
}
