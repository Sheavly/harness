import { MAX_MARKDOWN_BLOCK_DEPTH } from './normalise-markdown.constants.js';
import { MarkdownRefusal } from './normalise-markdown.errors.js';
import type {
  MarkdownContext,
  MarkdownRun,
  MdNode,
  MdPhrasing,
} from './normalise-markdown.types.js';
import { inlineRunsIn, literalRuns } from './normalise-markdown-inline.utils.js';

/** One line of a flattened block: its runs, with no line break in them. */
type Line = MarkdownRun[];

const plain = (text: string): MarkdownRun => ({ text });

/** Runs cut into lines at their line breaks (a hard break, or the lines of a text). */
function linesOfRuns(runs: readonly MarkdownRun[]): Line[] {
  const lines: Line[] = [[]];

  for (const run of runs) {
    const parts = run.text.split('\n');

    parts.forEach((part, index) => {
      if (index > 0) lines.push([]);

      if (part !== '') lines.at(-1)?.push({ ...run, text: part });
    });
  }

  return lines;
}

/**
 * A table row as one line: its cells' runs, links and styles kept, a ` | ` between the cells, each
 * run's text on one line.
 */
function rowRuns(params: {
  cells: readonly { children: MdPhrasing[] }[];
  context: MarkdownContext;
}): Line {
  const { cells, context } = params;

  return cells.flatMap((cell, index) => [
    ...(index === 0 ? [] : [plain(' | ')]),
    ...inlineRunsIn({ nodes: cell.children, context }).map((run) => ({
      ...run,
      text: run.text.replaceAll(/\s+/g, ' '),
    })),
  ]);
}

/** Each line of `lines` led by `first` for the first and by `rest` for the others. */
function led(params: { lines: readonly Line[]; first: string; rest: string }): Line[] {
  const { lines, first, rest } = params;

  return lines.map((line, index) => [plain(index === 0 ? first : rest), ...line]);
}

/** The lines of a list: a marker (`- `, `3. `) before each item, its other lines indented under it. */
function listLines(params: {
  node: Extract<MdNode, { type: 'list' }>;
  context: MarkdownContext;
  depth: number;
}): Line[] {
  const { node, context, depth } = params;
  const start = node.start ?? 1;

  return node.children.flatMap((item, index) => {
    const marker = node.ordered === true ? `${String(start + index)}. ` : '- ';
    const inside = flatLines({ nodes: item.children, context, depth: depth + 1 });

    return led({
      lines: inside.length === 0 ? [[]] : inside,
      first: marker,
      rest: ' '.repeat(marker.length),
    });
  });
}

/** The lines of one block, as a reader of plain text would see them. */
function blockLines(params: { node: MdNode; context: MarkdownContext; depth: number }): Line[] {
  const { node, context, depth } = params;

  switch (node.type) {
    case 'paragraph':
      return linesOfRuns(inlineRunsIn({ nodes: node.children, context }));
    case 'heading':
      return linesOfRuns(
        inlineRunsIn({ nodes: node.children, context }).map((run) => ({
          ...run,
          strong: true as const,
        })),
      );
    case 'html':
      return linesOfRuns(literalRuns(node.value));
    case 'code':
      return node.value.split('\n').map((line) => [{ text: line, code: true as const }]);
    case 'thematicBreak':
      return [[plain('---')]];
    case 'table':
      return node.children.map((row) => rowRuns({ cells: row.children, context }));
    case 'list':
      return listLines({ node, context, depth });
    case 'blockquote':
      return led({
        lines: flatLines({ nodes: node.children, context, depth: depth + 1 }),
        first: '> ',
        rest: '> ',
      });
    default:
      return [];
  }
}

/**
 * Blocks as lines of text, for what does not fit the wire's depth: a nested list is indented
 * under its item with its marker (`- `, `1. `), a quote is led by `> `, a code block is its lines,
 * a table is its rows. Nothing is dropped. Throws `MarkdownRefusal` past `MAX_MARKDOWN_BLOCK_DEPTH`
 * levels (more than the parser makes of any source within the caps).
 */
export function flatLines(params: {
  nodes: readonly MdNode[];
  context: MarkdownContext;
  depth: number;
}): Line[] {
  const { nodes, context, depth } = params;

  if (depth > MAX_MARKDOWN_BLOCK_DEPTH) throw new MarkdownRefusal('too_deep');

  return nodes.flatMap((node) => blockLines({ node, context, depth }));
}
