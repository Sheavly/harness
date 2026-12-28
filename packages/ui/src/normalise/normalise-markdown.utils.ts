import { MAX_VIEW_DEPTH } from '@sheavly/protocol/view/component.constants';
import { validateView as validateWire } from '@sheavly/protocol/view/view-validate.utils';
import { authoredMarkdownSchema } from '../authoring/authoring.validator.js';
import type { NormaliseRule, RuleIssue, RuleNode, RuleResult } from './normalise.types.js';
import { MARKDOWN_FITS, MARKDOWN_RULE } from './normalise-markdown.constants.js';
import { MarkdownRefusal } from './normalise-markdown.errors.js';
import type { MarkdownExpansion, MarkdownMemo } from './normalise-markdown.types.js';
import { documentChildren } from './normalise-markdown-blocks.utils.js';
import { sharedMarkdownMemo } from './normalise-markdown-memo.utils.js';
import { parseMarkdown } from './normalise-markdown-parse.utils.js';

/** The indexes of a path (`root.children.1.items.0` is 1, 0): one for each container above it. */
function indexesOf(path: string): string[] {
  return path.match(/\d+/g) ?? [];
}

/** The ids a component made from the markdown at `path` may use: its indexes, never any text. */
function idPrefixOf(path: string): string {
  return ['md', ...indexesOf(path)].join('-');
}

/**
 * The levels the children of the stack a markdown becomes may take: the wire's depth less the
 * stack's own, which is one more than the containers above it (the root is level 1). Everything
 * the markdown makes is fitted to it, so where the author puts the markdown decides how much
 * nesting stays structured and never whether the reply is accepted. Under 1 the stack itself is
 * on the deepest level and holds nothing: the author put it too deep.
 */
function roomAt(path: string): number {
  return MAX_VIEW_DEPTH - (indexesOf(path).length + 1);
}

/** Where an authored markdown is wrong: `source` for the cap, the node itself otherwise. */
function authoredIssues(node: RuleNode): RuleIssue[] {
  const parsed = authoredMarkdownSchema.safeParse(node);

  if (parsed.success) return [];

  return parsed.error.issues.map((issue) => ({
    path: issue.path[0] === 'source' ? 'source' : '',
    code: issue.code === 'too_big' ? 'too_big' : 'invalid_type',
  }));
}

/**
 * What a source comes to at a place: parsed once (refused first when the budget says it would be
 * slow), then converted as `MARKDOWN_FITS` lists them, the most structure first, and kept as the
 * first that the wire takes as a stack of its own (size, component count, what a list or a stack
 * may hold: `validateView`). So a long or dense reply is not refused for what it would be as
 * structure when it fits as lines of text, or as a few texts, or as plain words: only a source
 * that fits as none is `too_big`. The converter's refusal for what no fit changes (nesting past
 * the bound) ends it; one for size (a table too wide, a cell of too many runs) tries the next.
 * Anything else is a bug to surface. The whole view is checked after the rules, and past its size
 * an issue is at the root; what alone cannot fit is refused here, at the markdown that made it,
 * and that bound is also what keeps a kept expansion small.
 */
function expansionOf(params: {
  source: string;
  idPrefix: string;
  room: number;
}): MarkdownExpansion {
  const parsed = parseMarkdown(params.source);

  if (!parsed.ok) return parsed;

  for (const fit of MARKDOWN_FITS) {
    const context = {
      definitions: parsed.definitions,
      idPrefix: params.idPrefix,
      tables: { count: 0 },
      quoted: false,
      fit,
    };

    try {
      const children = documentChildren({ tree: parsed.tree, context, room: params.room });

      if (validateWire({ type: 'stack', children }).length === 0) return { ok: true, children };
    } catch (caughtError) {
      if (!(caughtError instanceof MarkdownRefusal)) throw caughtError;

      if (caughtError.code !== 'too_big') return { ok: false, code: caughtError.code };
    }
  }

  return { ok: false, code: 'too_big' };
}

function expandMarkdown(params: { node: RuleNode; path: string; memo: MarkdownMemo }): RuleResult {
  const { node, path, memo } = params;
  const issues = authoredIssues(node);

  if (issues.length > 0) return { ok: false, issues };

  const room = roomAt(path);

  if (room < 1) return { ok: false, issues: [{ path: '', code: 'too_deep' }] };

  const source = String(node.source);
  const idPrefix = idPrefixOf(path);
  // The place is in the key (`idPrefix` has one index for each container above), so what is kept
  // for one depth is never served for another.
  const expansion = memo.expand({
    source,
    idPrefix,
    make: () => expansionOf({ source, idPrefix, room }),
  });

  if (!expansion.ok) return { ok: false, issues: [{ path: '', code: expansion.code }] };

  return {
    ok: true,
    node: {
      ...(node.id === undefined ? {} : { id: node.id }),
      ...(node.alt === undefined ? {} : { alt: node.alt }),
      type: 'stack',
      children: expansion.children,
    },
  };
}

/**
 * The markdown rule (spec §4.6): a `markdown` component becomes core components, once, when the
 * view is written, so no UI parses markdown. CommonMark and GFM tables and strikethrough become
 * `text` runs, `section`, `list`, `code`, `table`, `divider` and link runs; raw HTML is literal
 * text and an image is a link. The root is a `stack` with the markdown's `id` and `alt`. A source
 * the parser would be slow on, or one that does not fit the wire's depth, width or run bounds, is
 * refused at the markdown component's own path (the wire check after the rules refuses one that
 * is too big overall, at the same path). Expansions are memoised in `memo` by the hash of the
 * source and the place it stands.
 */
export function markdownRule(options: { memo?: MarkdownMemo } = {}): NormaliseRule {
  const memo = options.memo ?? sharedMarkdownMemo;

  return {
    name: MARKDOWN_RULE,
    applies: (node) => node.type === 'markdown',
    rewrite: (node, { path }) => expandMarkdown({ node, path, memo }),
  };
}
