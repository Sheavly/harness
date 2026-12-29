import { LANGUAGE_PATTERN } from '@sheavly/protocol/view/view.constants';
import type {
  MarkdownComponent,
  MarkdownContext,
  MarkdownRun,
  MdHeading,
  MdListItem,
  MdNode,
  MdRoot,
} from './normalise-markdown.types.js';
import { flatLines } from './normalise-markdown-flat.utils.js';
import {
  capRuns,
  inlineRunsIn,
  literalRuns,
  mergeRunLists,
  runGroups,
  runsOfLines,
} from './normalise-markdown-inline.utils.js';
import { tableComponent } from './normalise-markdown-table.utils.js';

// Every function here is given `room`: the levels the component it makes may take, itself
// included, down to the wire's deepest level. A `text`, a `code`, a `divider` and a `table` take
// one; a `list`, a `stack` and a `section` take one and need one more for what they hold. What
// does not fit is not refused: it is written as the lines of a `text` (`flatLines`), so a reply
// is never refused for how deep its lists and quotes nest.

/** A `text` component for each group of runs the wire takes, muted when it stands in a quote. */
function textComponents(params: { runs: readonly MarkdownRun[]; context: MarkdownContext }) {
  const { runs, context } = params;

  return runGroups(runs).map((content) => ({
    type: 'text',
    content,
    ...(context.quoted ? { tone: 'muted' } : {}),
  }));
}

/** Blocks that do not fit as the lines of a text (a nested list indented under its item). */
function flattened(params: {
  nodes: readonly MdNode[];
  context: MarkdownContext;
}): MarkdownComponent[] {
  const lines = flatLines({ nodes: params.nodes, context: params.context, depth: 0 });

  return textComponents({ runs: runsOfLines(lines), context: params.context });
}

/** The language of a fence: the first word of its info string, when it is one the wire accepts. */
function languageOf(info: string | null | undefined): string | undefined {
  const word = info?.trim().split(/\s+/)[0]?.toLowerCase();

  return word !== undefined && LANGUAGE_PATTERN.test(word) ? word : undefined;
}

/**
 * A list item as one component. With room for a stack and its content it is what the item holds
 * (the one component, or a stack of them); with room for one level only it is a `text` of the
 * item's lines, so a third level of bullets nests as indented lines in the second.
 */
function itemComponent(params: {
  item: MdListItem;
  context: MarkdownContext;
  room: number;
}): MarkdownComponent {
  const { item, context, room } = params;

  if (room >= 2) {
    const parts = blocks({ nodes: item.children, context, room: room - 1 });

    if (parts.length === 0) return { type: 'text', content: '' };

    return parts.length === 1 && parts[0] ? parts[0] : { type: 'stack', children: parts };
  }

  const runs = capRuns(runsOfLines(flatLines({ nodes: item.children, context, depth: 0 })));

  return {
    type: 'text',
    content: runs.length === 0 ? '' : runs,
    ...(context.quoted ? { tone: 'muted' } : {}),
  };
}

/** The component(s) of one block that is not a heading. */
function blockComponents(params: {
  node: MdNode;
  context: MarkdownContext;
  room: number;
}): MarkdownComponent[] {
  const { node, context, room } = params;

  switch (node.type) {
    case 'paragraph':
      return textComponents({ runs: inlineRunsIn({ nodes: node.children, context }), context });
    case 'html':
      // Raw HTML is never interpreted: it is shown as the text it is.
      return textComponents({ runs: literalRuns(node.value), context });

    case 'code': {
      const language = languageOf(node.lang);

      return [{ type: 'code', text: node.value, ...(language === undefined ? {} : { language }) }];
    }

    case 'thematicBreak':
      return [{ type: 'divider' }];
    case 'table':
      return [tableComponent({ node, context })];
    case 'list':
      if (room < 2 || context.fit !== 'structured') return flattened({ nodes: [node], context });

      return [
        {
          type: 'list',
          ...(node.ordered === true ? { ordered: true } : {}),
          items: node.children.map((item) => itemComponent({ item, context, room: room - 1 })),
        },
      ];
    case 'blockquote':
      if (room < 2 || context.fit !== 'structured') return flattened({ nodes: [node], context });

      return [
        {
          type: 'stack',
          children: blocks({
            nodes: node.children,
            context: { ...context, quoted: true },
            room: room - 1,
          }),
        },
      ];
    default:
      // A definition is consumed by the links that name it; nothing else is made by this parser.
      return [];
  }
}

/** A heading's runs, or none for an empty heading. */
function titleRuns(params: { heading: MdHeading; context: MarkdownContext }): MarkdownRun[] {
  return inlineRunsIn({ nodes: params.heading.children, context: params.context });
}

/** Neighbouring texts of one tone as one text (paragraphs a blank line apart), the rest as they are. */
function mergedTexts(components: readonly MarkdownComponent[]): MarkdownComponent[] {
  const merged: MarkdownComponent[] = [];
  let pending: MarkdownRun[][] = [];
  let tone: unknown;

  const flush = () => {
    const content = runGroups(mergeRunLists(pending));

    merged.push(
      ...content.map((runs) => ({ type: 'text', content: runs, ...(tone ? { tone } : {}) })),
    );
    pending = [];
  };

  for (const component of components) {
    if (component.type !== 'text') {
      flush();
      merged.push(component);
      continue;
    }

    if (pending.length > 0 && component.tone !== tone) flush();

    tone = component.tone;
    pending.push(typeof component.content === 'string' ? [] : (component.content as MarkdownRun[]));
  }

  flush();

  return merged;
}

/** The components of a run of blocks as the fit has them: from `merged` on, neighbouring texts are one. */
function finished(params: {
  components: MarkdownComponent[];
  context: MarkdownContext;
}): MarkdownComponent[] {
  const { components, context } = params;

  if (context.fit !== 'merged' && context.fit !== 'plain') return components;

  return mergedTexts(components).map((component) =>
    component.type === 'section'
      ? { ...component, children: mergedTexts(component.children as MarkdownComponent[]) }
      : component,
  );
}

/** A heading with no room for a section: a text in bold. */
function headingText(params: {
  heading: MdHeading;
  context: MarkdownContext;
}): MarkdownComponent[] {
  const runs = titleRuns(params).map((run) => ({ ...run, strong: true as const }));

  return runs.length === 0 ? [] : textComponents({ runs, context: params.context });
}

/**
 * The components of a run of blocks, with `room` levels. A heading opens a `section` (level 1 to
 * 3: deeper headings clamp to 3) holding the blocks up to the next heading, and the next heading's
 * section is its SIBLING, never inside it: a heading costs one level whatever the document, so a
 * reply with headings keeps room for its lists. With no room for a section (room 1) a heading is
 * a bold text.
 */
function blocks(params: {
  nodes: readonly MdNode[];
  context: MarkdownContext;
  room: number;
}): MarkdownComponent[] {
  const { nodes, context, room } = params;
  const top: MarkdownComponent[] = [];
  let target = top;
  let targetRoom = room;

  for (const node of nodes) {
    if (node.type !== 'heading') {
      target.push(...blockComponents({ node, context, room: targetRoom }));
      continue;
    }

    if (room < 2) {
      top.push(...headingText({ heading: node, context }));
      continue;
    }

    const title = titleRuns({ heading: node, context });
    const children: MarkdownComponent[] = [];

    top.push({
      type: 'section',
      title: title.length === 0 ? '' : title,
      level: Math.min(node.depth, 3),
      children,
    });
    target = children;
    targetRoom = room - 1;
  }

  return finished({ components: top, context });
}

/**
 * The components of a whole parsed document: the children of the stack the markdown becomes.
 * `room` is the levels from those children down to the wire's deepest (the stack's own level
 * and everything above it are not counted).
 */
export function documentChildren(params: {
  tree: MdRoot;
  context: MarkdownContext;
  room: number;
}): MarkdownComponent[] {
  return blocks({ nodes: params.tree.children, context: params.context, room: params.room });
}
