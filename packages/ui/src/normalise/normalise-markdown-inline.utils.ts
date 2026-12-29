import { MAX_INLINE_RUNS, MAX_RUN_TEXT_CHARS } from '@sheavly/protocol/view/view.constants';
import { MAX_MARKDOWN_NESTING } from './normalise-markdown.constants.js';
import { MarkdownRefusal } from './normalise-markdown.errors.js';
import type {
  MarkdownContext,
  MarkdownDefinitions,
  MarkdownRun,
  MdPhrasing,
  RunStyle,
} from './normalise-markdown.types.js';
import { misleadingTargetHost, safeLinkUrl } from './normalise-markdown-link.utils.js';

const styleKeys = (run: MarkdownRun) =>
  `${run.strong === true}|${run.em === true}|${run.code === true}|${run.href?.url ?? ''}`;

/**
 * Runs as the wire takes them: empty pieces dropped, neighbours with the same style joined, and a
 * piece over the wire's cap for one run split. Deterministic, and the same text in the same
 * style always comes out as the same runs.
 */
function tidyRuns(runs: readonly MarkdownRun[]): MarkdownRun[] {
  const merged: MarkdownRun[] = [];

  for (const run of runs) {
    if (run.text === '') continue;

    const last = merged.at(-1);

    if (last !== undefined && styleKeys(last) === styleKeys(run)) last.text += run.text;
    else merged.push({ ...run });
  }

  return merged.flatMap((run) => splitRun(run));
}

/** A run cut into pieces of at most the cap, never inside a surrogate pair. */
function splitRun(run: MarkdownRun): MarkdownRun[] {
  const pieces: MarkdownRun[] = [];
  let rest = run.text;

  while (rest.length > MAX_RUN_TEXT_CHARS) {
    let cut = MAX_RUN_TEXT_CHARS;
    const before = rest.charCodeAt(cut - 1);

    // A high surrogate at the cut would be torn from its pair.
    if (before >= 0xd800 && before <= 0xdbff) cut -= 1;

    pieces.push({ ...run, text: rest.slice(0, cut) });
    rest = rest.slice(cut);
  }

  pieces.push({ ...run, text: rest });

  return pieces;
}

/** The nodes of inline content as styled pieces, before they are tidied. */
function pieces(params: {
  nodes: readonly MdPhrasing[];
  definitions: MarkdownDefinitions;
  style: RunStyle;
  depth: number;
}): MarkdownRun[] {
  const { nodes, definitions, style, depth } = params;

  if (depth > MAX_MARKDOWN_NESTING) throw new MarkdownRefusal('too_deep');

  return nodes.flatMap((node) => piecesOf({ node, definitions, style, depth }));
}

/** A link's pieces: styled as a link when its URL is one the wire allows, else just its text. */
function linkPieces(params: {
  url: string | undefined;
  children: readonly MdPhrasing[];
  definitions: MarkdownDefinitions;
  style: RunStyle;
  depth: number;
}): MarkdownRun[] {
  const { url, children, definitions, style, depth } = params;
  const safe = url === undefined ? undefined : safeLinkUrl(url);
  const linked: RunStyle = safe === undefined ? style : { ...style, href: { url: safe } };
  const label = pieces({ nodes: children, definitions, style: linked, depth: depth + 1 });

  return safe === undefined ? label : [...label, ...hostNote({ label, url: safe, style })];
}

/**
 * Where a link goes, in words, when its text names another host (`[bank.com](https://evil.com)`
 * is followed by ` (evil.com)`), as plain text beside the link and never a link itself.
 */
function hostNote(params: {
  label: readonly MarkdownRun[];
  url: string;
  style: RunStyle;
}): MarkdownRun[] {
  const text = params.label.map((run) => run.text).join('');
  const host = misleadingTargetHost({ label: text, url: params.url });

  return host === undefined ? [] : [{ text: ` (${host})`, ...params.style }];
}

/** An image is a link to its URL labelled with its alt text: the wire has no remote images. */
function imagePieces(params: {
  alt: string | null | undefined;
  url: string | undefined;
  style: RunStyle;
}) {
  const { alt, url, style } = params;
  const safe = url === undefined ? undefined : safeLinkUrl(url);
  const label = alt === undefined || alt === null || alt === '' ? (safe ?? '') : alt;
  const run: MarkdownRun = {
    text: label,
    ...style,
    ...(safe === undefined ? {} : { href: { url: safe } }),
  };

  return safe === undefined ? [run] : [run, ...hostNote({ label: [run], url: safe, style })];
}

function piecesOf(params: {
  node: MdPhrasing;
  definitions: MarkdownDefinitions;
  style: RunStyle;
  depth: number;
}): MarkdownRun[] {
  const { node, definitions, style, depth } = params;
  const below = { definitions, depth: depth + 1 };

  switch (node.type) {
    case 'text':
    case 'html':
      return [{ text: node.value, ...style }];
    case 'inlineCode':
      return [{ text: node.value, ...style, code: true }];
    case 'break':
      return [{ text: '\n', ...style }];
    case 'strong':
      return pieces({ nodes: node.children, style: { ...style, strong: true }, ...below });
    case 'emphasis':
      return pieces({ nodes: node.children, style: { ...style, em: true }, ...below });
    case 'delete':
      // The wire has no strike-through: the markers stay, so what was struck is still readable.
      return [
        { text: '~~', ...style },
        ...pieces({ nodes: node.children, style, ...below }),
        { text: '~~', ...style },
      ];
    case 'link':
      return linkPieces({ url: node.url, children: node.children, style, definitions, depth });
    case 'linkReference':
      return linkPieces({
        url: definitions.get(node.identifier),
        children: node.children,
        style,
        definitions,
        depth,
      });
    case 'image':
      return imagePieces({ alt: node.alt, url: node.url, style });
    case 'imageReference':
      return imagePieces({ alt: node.alt, url: definitions.get(node.identifier), style });
    default:
      // A node type this parser setup never makes (footnotes are off): nothing to show.
      return [];
  }
}

/**
 * The inline content as runs for a `text`, a heading or a cell: CommonMark and GFM inline syntax
 * to `strong`, `em`, `code` and `href` styles. Raw HTML stays visible as text, an image is a link
 * run labelled with its alt, and a link whose URL the wire refuses (`javascript:`, a relative
 * path) is its text alone. Throws `MarkdownRefusal` when the inline nesting is too deep.
 */
function inlineRuns(params: {
  nodes: readonly MdPhrasing[];
  definitions: MarkdownDefinitions;
}): MarkdownRun[] {
  return tidyRuns(pieces({ ...params, style: {}, depth: 0 }));
}

/** A run's text with the URL it linked to after it, unless the text is the URL. */
function textWithUrl(run: MarkdownRun): string {
  return run.href === undefined || run.href.url === run.text
    ? run.text
    : `${run.text} (${run.href.url})`;
}

/**
 * The inline content of `nodes` in the fit of `context` (`inlineRuns`): as it stands, or for the
 * `plain` fit with no style and a link as its text followed by its URL, the shortest the same
 * words can be written in runs.
 */
export function inlineRunsIn(params: {
  nodes: readonly MdPhrasing[];
  context: MarkdownContext;
}): MarkdownRun[] {
  const { nodes, context } = params;
  const runs = inlineRuns({ nodes, definitions: context.definitions });

  return context.fit === 'plain' ? tidyRuns(runs.map((run) => ({ text: textWithUrl(run) }))) : runs;
}

/** Lists of runs as the runs of one text, a blank line between the lists (the paragraphs). */
export function mergeRunLists(lists: readonly (readonly MarkdownRun[])[]): MarkdownRun[] {
  return tidyRuns(
    lists
      .filter((list) => list.length > 0)
      .flatMap((list, index) => (index === 0 ? list : [{ text: '\n\n' }, ...list])),
  );
}

/** The runs of a literal text (raw HTML a block holds): tidy, in the same style as any other. */
export function literalRuns(text: string): MarkdownRun[] {
  return tidyRuns([{ text }]);
}

/** Lines of runs as the runs of one text: a line break between them, neighbours of a style joined. */
export function runsOfLines(lines: readonly (readonly MarkdownRun[])[]): MarkdownRun[] {
  return tidyRuns(lines.flatMap((line, index) => (index === 0 ? line : [{ text: '\n' }, ...line])));
}

/**
 * Runs as one `text` takes them: at most `MAX_INLINE_RUNS`, the tail past the last one kept as
 * plain text in it: its styles are lost, its words are not, and a link in it is its text followed
 * by its URL in brackets, so where it went stays visible. Throws `MarkdownRefusal` (`too_big`)
 * when even that does not fit.
 */
export function capRuns(runs: readonly MarkdownRun[]): MarkdownRun[] {
  if (runs.length <= MAX_INLINE_RUNS) return [...runs];

  const kept = runs.slice(0, MAX_INLINE_RUNS - 1);
  const tail = runs
    .slice(MAX_INLINE_RUNS - 1)
    .map(textWithUrl)
    .join('');

  const capped = tidyRuns([...kept, { text: tail }]);

  // A tail longer than one run holds is refused, not cut: no text is silently lost.
  if (capped.length > MAX_INLINE_RUNS) throw new MarkdownRefusal('too_big');

  return capped;
}

/** Runs cut into groups the wire takes for one `text` component. */
export function runGroups(runs: readonly MarkdownRun[]): MarkdownRun[][] {
  const groups: MarkdownRun[][] = [];

  for (let start = 0; start < runs.length; start += MAX_INLINE_RUNS) {
    groups.push(runs.slice(start, start + MAX_INLINE_RUNS));
  }

  return groups;
}
