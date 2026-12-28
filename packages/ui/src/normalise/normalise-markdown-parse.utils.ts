import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfmStrikethroughFromMarkdown } from 'mdast-util-gfm-strikethrough';
import { gfmTableFromMarkdown } from 'mdast-util-gfm-table';
import { gfmStrikethrough } from 'micromark-extension-gfm-strikethrough';
import { gfmTable } from 'micromark-extension-gfm-table';
import type {
  MarkdownDefinitions,
  MdNode,
  MdRoot,
  ParsedMarkdown,
} from './normalise-markdown.types.js';
import { markdownBudgetIssue } from './normalise-markdown-budget.utils.js';
import { cleanMarkdownSource } from './normalise-markdown-clean.utils.js';

/**
 * CommonMark with GFM tables and strikethrough, and nothing else: no HTML is rendered (the parser
 * only builds a tree, in which raw HTML is a node), no footnotes, no autolink literals, no task
 * lists.
 */
function parseTree(source: string): MdRoot {
  return fromMarkdown(source, {
    extensions: [gfmTable(), gfmStrikethrough()],
    mdastExtensions: [gfmTableFromMarkdown(), gfmStrikethroughFromMarkdown()],
  });
}

/** The children of a node that has any. */
function childrenOf(node: MdRoot | MdNode): readonly MdNode[] {
  return 'children' in node ? (node.children as readonly MdNode[]) : [];
}

/**
 * Every link definition of the document, in reading order: the first definition of a name wins,
 * as in CommonMark. Iterative, so a deep tree cannot overflow the stack.
 */
function definitionsOf(root: MdRoot): MarkdownDefinitions {
  const found = new Map<string, string>();
  const pending: (MdRoot | MdNode)[] = [root];

  while (pending.length > 0) {
    const node = pending.pop();

    if (node === undefined) break;

    if (node.type === 'definition' && !found.has(node.identifier)) {
      found.set(node.identifier, node.url);
    }

    pending.push(...childrenOf(node).toReversed());
  }

  return found;
}

/**
 * The parse of a source: refused first when the budget says it would be slow (before the parser
 * reads a character of it), else the tree and its link definitions. The tree is the parser's
 * and can be several megabytes: it is never kept past the conversion that reads it.
 */
export function parseMarkdown(source: string): ParsedMarkdown {
  const cleaned = cleanMarkdownSource(source);
  const code = markdownBudgetIssue(cleaned);

  if (code !== undefined) return { ok: false, code };

  const tree = parseTree(cleaned);

  return { ok: true, tree, definitions: definitionsOf(tree) };
}
