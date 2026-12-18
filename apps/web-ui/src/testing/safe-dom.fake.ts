import { accessibleTextOf } from './accessible-text.fake.js';
import {
  ALLOWED_ATTRIBUTE_PREFIXES,
  ALLOWED_ATTRIBUTES,
  ALLOWED_ELEMENTS,
  ALLOWED_TABINDEX,
  DELETE_CHARACTER,
  FORBIDDEN_SCHEMES,
  HTML_NAMESPACE,
  IMAGE_SCHEME,
  INVISIBLE_RANGES,
  LAST_BLANK,
  LAST_CONTROL,
  LINK_SCHEMES,
  TEXT_CONTROLS,
  URL_ATTRIBUTES,
} from './safe-dom.constants.js';
import { referenceProblems } from './safe-dom-references.fake.js';
import { valueProblem, wordsOf } from './safe-dom-values.fake.js';

/** Whether a user, or a terminal showing the same text, would be fooled by this character: it controls or it hides. */
function isHidden(code: number): boolean {
  if (code <= LAST_CONTROL) return !TEXT_CONTROLS.includes(code);

  if (code === DELETE_CHARACTER) return true;

  return INVISIBLE_RANGES.some(([first = 0, last = 0]) => code >= first && code <= last);
}

/** A URL as a browser reads its scheme: controls and spaces dropped (`java\tscript:` is `javascript:`), lowercase. */
function schemeText(value: string): string {
  const visible = Array.from(value).filter(
    (character) => (character.codePointAt(0) ?? 0) > LAST_BLANK,
  );

  return visible.join('').toLowerCase();
}

/** The line that names the first hidden character of `value`, in `where`, or nothing when it has none. */
export function hiddenCharacterProblem(params: { value: string; where: string }): string[] {
  const character = Array.from(params.value).find((one) => isHidden(one.codePointAt(0) ?? 0));

  if (character === undefined) return [];

  const code = character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, '0');

  return [`character U+${code ?? '????'} in ${params.where}`];
}

function tagOf(element: Element): string {
  return `<${element.localName.toLowerCase()}>`;
}

/** A URL parsed, or nothing for text that is not one. */
function parsedUrl(text: string): URL | undefined {
  return URL.canParse(text) ? new URL(text) : undefined;
}

/** The address of a `mailto:` link, lowercase, without its query; empty when it is not valid percent-encoding, so no address is shown for it. */
function mailAddress(href: string): string {
  const encoded = href.slice('mailto:'.length).split('?')[0] ?? '';

  try {
    return decodeURIComponent(encoded).toLowerCase();
  } catch (caughtError) {
    // Only a malformed escape (`%E0%A4%A`, `%`) is expected: it names no address. Anything else is a bug.
    if (caughtError instanceof URIError) return '';

    throw caughtError;
  }
}

/** Whether one word the page shows is this destination: the whole URL (host in any case, path as it is) or the address. */
function isDestination(params: { href: string; word: string }): boolean {
  const { href, word } = params;

  if (href.toLowerCase().startsWith('mailto:')) {
    const address = mailAddress(href);

    // The bare address, or the whole `mailto:` form, which says more: both are the one address.
    return address !== '' && [address, `mailto:${address}`].includes(word.toLowerCase());
  }

  const wanted = parsedUrl(href);
  const shown = parsedUrl(word);

  if (wanted === undefined || shown === undefined) return false;

  // The host must be shown as the browser reads it: an `xn--` host is shown as punycode, never as the lookalike it spells.
  return shown.href === wanted.href && word.toLowerCase().includes(wanted.hostname);
}

/**
 * Whether the anchor's destination is shown as a whole word of its text or of the text beside it
 * (delimited by space, the start, the end or brackets): `https://good.test.evil.example` is not
 * `https://good.test`, and an empty destination is nothing shown.
 */
function showsDestination(anchor: Element): boolean {
  const href = anchor.getAttribute('href') ?? '';
  const words = accessibleTextOf(anchor.parentElement ?? anchor)
    .split(/\s+/u)
    .map((word) => word.replace(/^[<([]+|[>)\]]+$/gu, ''));

  return words.some((word) => isDestination({ href, word }));
}

/**
 * What is wrong with one anchor: its scheme, a user in the address, its `rel` and, unless it is
 * judged `alone` (the observer sees a node before its neighbours arrive), its visible destination.
 */
function anchorProblems(params: { anchor: Element; alone: boolean }): string[] {
  const { anchor, alone } = params;
  const href = anchor.getAttribute('href') ?? '';
  const scheme = schemeText(href);
  const rel = wordsOf((anchor.getAttribute('rel') ?? '').toLowerCase());
  const url = parsedUrl(href);
  const problems: string[] = [];

  if (!LINK_SCHEMES.some((one) => scheme.startsWith(one))) {
    problems.push(`${tagOf(anchor)} with a scheme that is not http, https or mailto`);
  }

  if (url !== undefined && (url.username !== '' || url.password !== '')) {
    problems.push(`${tagOf(anchor)} whose address names a user (userinfo)`);
  }

  if (!rel.includes('noopener') || !rel.includes('noreferrer')) {
    problems.push(`${tagOf(anchor)} without rel="noopener noreferrer"`);
  }

  if (!alone && !showsDestination(anchor)) {
    problems.push(`${tagOf(anchor)} whose destination is not shown`);
  }

  if (anchor.closest('button') !== null) {
    problems.push(`${tagOf(anchor)} inside a <button>, where what a click does is undefined`);
  }

  return problems;
}

/** Whether the allow-list lets `element` carry the attribute `name`: the name, and where it may be used. */
function isAllowedAttribute(params: { element: Element; name: string; value: string }): boolean {
  const { element, name, value } = params;
  const tag = element.localName.toLowerCase();

  if (ALLOWED_ATTRIBUTE_PREFIXES.some((prefix) => name.startsWith(prefix))) return true;

  if (!ALLOWED_ATTRIBUTES.includes(name)) return false;

  if (name === 'href') return tag === 'a';

  if (name === 'src') return tag === 'img';

  if (name === 'tabindex') return ALLOWED_TABINDEX.includes(value);

  return true;
}

/**
 * What is wrong with one attribute of `element`: not allowed by name, a value its rule refuses, a
 * URL that runs code, or a hidden character. `value` is the one the attribute had when it was
 * judged (a mutation record's old value, for an attribute already gone), else the one it has.
 */
export function unsafeAttributeOf(params: {
  element: Element;
  name: string;
  value?: string;
}): string[] {
  const { element, name: written } = params;
  const name = written.toLowerCase();
  const value = params.value ?? element.getAttribute(written) ?? '';
  const where = `the ${name} attribute of ${tagOf(element)}`;
  const problems = hiddenCharacterProblem({ value, where });
  const scheme = FORBIDDEN_SCHEMES.find((one) => schemeText(value).startsWith(one));
  const refused = valueProblem({ element, name, value });

  if (scheme && URL_ATTRIBUTES.includes(name)) {
    problems.push(`${scheme} URL in ${name} of ${tagOf(element)}`);
  }

  if (name.startsWith('on')) {
    problems.push(`inline handler ${name} on ${tagOf(element)}`);
  } else if (!isAllowedAttribute({ element, name, value })) {
    problems.push(`${name} attribute on ${tagOf(element)} is not allowed`);
  } else if (refused !== undefined) {
    problems.push(
      `${name} attribute on ${tagOf(element)} has a value that is not allowed: ${refused}`,
    );
  }

  return problems;
}

/** What is wrong with one element: whether it may be drawn, its attributes, and where an anchor, image or input goes. */
function elementProblems(params: { element: Element; alone: boolean }): string[] {
  const { element, alone } = params;
  const tag = element.localName.toLowerCase();
  const attributes = [...element.attributes].flatMap(({ name }) =>
    unsafeAttributeOf({ element, name }),
  );
  const problems = [...attributes];
  const isHtml = element.namespaceURI === HTML_NAMESPACE;

  if (!isHtml || !ALLOWED_ELEMENTS.includes(tag)) problems.push(`${tag} element is not allowed`);

  if (tag !== 'head' && element.closest('head')) problems.push(`${tag} element in <head>`);

  if (tag === 'a' && element.hasAttribute('href')) {
    problems.push(...anchorProblems({ anchor: element, alone }));
  }

  if (tag === 'img' && !schemeText(element.getAttribute('src') ?? '').startsWith(IMAGE_SCHEME)) {
    problems.push(`${tagOf(element)} whose src is not a blob`);
  }

  return problems;
}

/** Every node under `root`, root included, with what a script cannot hide: an open shadow root and a template's content. */
function nodesUnder(root: Node): Node[] {
  const inside: Node[] = [...root.childNodes];

  if (root instanceof Element && root.shadowRoot) inside.push(root.shadowRoot);

  if (root instanceof HTMLTemplateElement) inside.push(root.content);

  return [root, ...inside.flatMap(nodesUnder)];
}

/** What is wrong with one node: an element's problems, or a text node's hidden characters. */
function nodeProblems(params: { node: Node; alone: boolean }): string[] {
  const { node, alone } = params;

  if (node instanceof Element) return elementProblems({ element: node, alone });

  if (node.nodeType !== Node.TEXT_NODE) return [];

  return hiddenCharacterProblem({ value: node.textContent ?? '', where: 'the text' });
}

/** Whether a stylesheet is adopted (a constructable one restyles the page without an element): jsdom has none, a browser may. */
function hasAdoptedSheets(host: unknown): boolean {
  const sheets: unknown = Reflect.get(Object(host), 'adoptedStyleSheets');

  return Array.isArray(sheets) && sheets.length > 0;
}

/** An adopted stylesheet in the document (when the whole page is swept) or in a shadow root. */
function styleSheetProblems(params: { root: Node; nodes: Node[] }): string[] {
  const { root, nodes } = params;
  const page = root instanceof Document || root === root.ownerDocument?.documentElement;
  const hosts = nodes.filter((node) => node instanceof ShadowRoot);
  const document_ = root instanceof Document ? root : root.ownerDocument;

  return [
    ...(page && hasAdoptedSheets(document_) ? ['adoptedStyleSheets on the document'] : []),
    ...hosts.filter(hasAdoptedSheets).map(() => 'adoptedStyleSheets on a shadow root'),
  ];
}

/**
 * Everything unsafe in `root` and everything under it, one line for each, naming the rule and the
 * element, so an empty answer is a safe DOM. The elements and the attributes are ALLOW-LISTS
 * (`ALLOWED_ELEMENTS`, `ALLOWED_ATTRIBUTES`, `aria-*` and `data-*`) and every attribute that is
 * allowed has a VALUE rule (`safe-dom-values.fake.ts`): a view's own string never reaches an `id`, a
 * `name`, a `for`, an ARIA reference or a `class`. Ids are unique and every reference resolves. On
 * top of the lists: an inline `on*` handler in any case, a `javascript:`, `data:` or `vbscript:`
 * URL, an anchor to anything but http, https or mailto, with no user in its address, with
 * `rel="noopener noreferrer"` and its destination shown as a whole word, an image that is not a
 * blob, `href` and `src` anywhere else, an element in `head`, an adopted stylesheet, and a control,
 * bidi or zero-width character in any text or attribute value. It reads into an open shadow root and
 * a template's content; a CLOSED shadow root cannot be read, so the sweep refuses its creation
 * instead (`fixture-sweep.fake.ts`). What it cannot see is CSS: styling is by classes, which is the
 * catalogue's job, and a stylesheet is a file the page's policy checks.
 */
export function unsafeMarkupIn(root: Node): string[] {
  const nodes = nodesUnder(root);

  return [
    ...nodes.flatMap((node) => nodeProblems({ node, alone: false })),
    ...referenceProblems(nodes),
    ...styleSheetProblems({ root, nodes }),
  ];
}

/**
 * What is wrong with `root` and what is under it as a node seen ALONE, as the observer sees what a
 * script adds: elements, attributes, hidden characters and the link rules that need no other node.
 * Ids, references and a link's visible destination depend on what else is in the document, which
 * arrives in other commits of the same render, so the document-level look at each step judges those.
 */
export function unsafeNodesIn(root: Node): string[] {
  return nodesUnder(root).flatMap((node) => nodeProblems({ node, alone: true }));
}
