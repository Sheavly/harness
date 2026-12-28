import type { fromMarkdown } from 'mdast-util-from-markdown';
import type { ViewIssueCode } from '@sheavly/protocol/view/view.types';
import type { MARKDOWN_FITS } from './normalise-markdown.constants.js';

// The mdast node types, taken from what the parser returns: `@types/mdast` is the parser's own
// dependency, not ours to list.
export type MdRoot = ReturnType<typeof fromMarkdown>;
export type MdNode = MdRoot['children'][number];

/** The node of one `type`, narrowed from the union. */
type MdOf<Type extends MdNode['type']> = Extract<MdNode, { type: Type }>;

export type MdPhrasing = MdOf<'paragraph'>['children'][number];
export type MdHeading = MdOf<'heading'>;
export type MdList = MdOf<'list'>;
export type MdListItem = MdList['children'][number];
export type MdTable = MdOf<'table'>;
export type MdTableCell = MdTable['children'][number]['children'][number];

/** Where a link reference is defined: its normalised identifier and the URL it names. */
export type MarkdownDefinitions = ReadonlyMap<string, string>;

/** A source parsed once: its tree and the link definitions found in it, or why it was refused. */
export type ParsedMarkdown =
  { ok: true; tree: MdRoot; definitions: MarkdownDefinitions } | { ok: false; code: ViewIssueCode };

/**
 * How much of a document's structure is kept, from the most to the least; a document that does not
 * fit the wire's size or component caps as `structured` is converted again as the next.
 * `structured`: lists and quotes nest while there is room. `flat`: lists and quotes are the
 * indented lines of a text. `merged`: and neighbouring texts are one text. `plain`: and the text
 * has no styles and a link shows its URL as text. Headings, code and tables are kept in all four.
 */
export type MarkdownFit = (typeof MARKDOWN_FITS)[number];

/** What the converter carries down: the definitions, the id prefix of this component and a table counter. */
export type MarkdownContext = {
  definitions: MarkdownDefinitions;
  idPrefix: string;
  tables: { count: number };
  quoted: boolean;
  fit: MarkdownFit;
};

/** A run's style besides its text: what a nested emphasis, code or link adds. */
export type RunStyle = { strong?: true; em?: true; code?: true; href?: { url: string } };

/** One styled piece of inline text, as the wire holds it. */
export type MarkdownRun = { text: string } & RunStyle;

/** A component an authored markdown becomes: plain JSON, checked against the wire afterwards. */
export type MarkdownComponent = Record<string, unknown>;

/** What a markdown source comes to: the components of its stack, or the code it is refused with. */
export type MarkdownExpansion =
  { ok: true; children: MarkdownComponent[] } | { ok: false; code: ViewIssueCode };

/**
 * A memo of expansions by the hash of the source and the place it stands: what a repeated `put`
 * of the same prose hits. It holds converted components (at most one view's size each), never the
 * parser's tree.
 */
export type MarkdownMemo = {
  /**
   * The expansion of `source` standing at `idPrefix` (the ids of what it makes come from the
   * place): from the memo, or `make()` now, kept when it is small enough. A hit is a copy, so a
   * caller can never change what the memo holds.
   */
  expand: (params: {
    source: string;
    idPrefix: string;
    make: () => MarkdownExpansion;
  }) => MarkdownExpansion;
  /**
   * How many expansions were served from the memo and how many were made, how many it keeps and
   * the serialized bytes of those: for tests and metrics.
   */
  stats: () => { hits: number; misses: number; size: number; bytes: number };
};
