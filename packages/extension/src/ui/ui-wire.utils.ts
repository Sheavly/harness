import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { isRecord, pathId } from '@sheavly/protocol/view/view-bounds.utils';
import { MAX_UI_ISSUES } from './ui.constants.js';
import type { UiIssue, UiPolicy } from './ui.types.js';

/** One place in the tree still to look at, and whether a `confirm` gates it. */
type Pending = { node: unknown; path: string; confirmed: boolean };

/** What the walk finds and what it is held to. */
type Walk = { policy: UiPolicy; issues: UiIssue[]; pending: Pending[] };

/** The elements of `list` as places under `path`, when it is an array. */
function placesIn(params: { list: unknown; path: string; confirmed: boolean }): Pending[] {
  const { list, path, confirmed } = params;

  if (!Array.isArray(list)) return [];

  return list.map((node: unknown, index) => ({
    node,
    path: `${path}.${String(index)}`,
    confirmed,
  }));
}

/** An action reference the extension does not serve. */
function checkAction(params: { walk: Walk; ref: unknown; path: string }): void {
  const { walk, ref, path } = params;

  if (isRecord(ref) && typeof ref.name === 'string' && !walk.policy.actions.has(ref.name)) {
    walk.issues.push({ path, code: 'undeclared_action' });
  }
}

/** A node-entries source whose node is not the extension's own. */
function checkSource(params: { walk: Walk; source: unknown; path: string }): void {
  const { walk, source, path } = params;

  if (!isRecord(source) || source.kind !== 'node-entries') return;

  const node = nodeIdSchema.safeParse(source.node);

  if (!node.success || !walk.policy.ownsNode(node.data)) {
    walk.issues.push({ path, code: 'source_not_owned' });
  }
}

/** The actions a button, a form, a choice, a media input or a table's paging names, and a `danger` button outside a `confirm`. */
function checkInteraction(params: {
  walk: Walk;
  node: Record<string, unknown>;
  path: string;
  confirmed: boolean;
}) {
  const { walk, node, path, confirmed } = params;
  const at = (field: string) => ({ walk, path: `${path}.${field}` });

  switch (node.type) {
    case 'button':
      checkAction({ ...at('action'), ref: node.action });

      if (node.style === 'danger' && !confirmed) {
        walk.issues.push({ path, code: 'danger_without_confirm' });
      }

      break;
    case 'choice':
      checkAction({ ...at('action'), ref: node.action });
      break;
    case 'media':
      checkAction({
        walk,
        path: `${path}.input.action`,
        ref: isRecord(node.input) ? node.input.action : undefined,
      });
      break;
    case 'form':
      checkAction({
        walk,
        path: `${path}.submit.action`,
        ref: isRecord(node.submit) ? node.submit.action : undefined,
      });
      checkAction({
        walk,
        path: `${path}.cancel.action`,
        ref: isRecord(node.cancel) ? node.cancel.action : undefined,
      });
      break;
    default:
      break;
  }
}

/** The places directly inside a node: children, section actions, a confirm's child, table rows. */
function childPlaces(params: {
  node: Record<string, unknown>;
  path: string;
  confirmed: boolean;
}): Pending[] {
  const { node, path, confirmed } = params;
  const inside = (field: string, gated = confirmed) =>
    placesIn({ list: node[field], path: `${path}.${field}`, confirmed: gated });

  switch (node.type) {
    case 'stack':
      return inside('children');
    case 'section':
      return [...inside('actions'), ...inside('children')];
    case 'list':
      return inside('items');
    case 'confirm':
      return [{ node: node.child, path: `${path}.child`, confirmed: true }];
    default:
      return [];
  }
}

/** A table's paging actions and its rows' buttons. */
function checkTable(params: { walk: Walk; node: Record<string, unknown>; path: string }): void {
  const { walk, node, path } = params;

  if (isRecord(node.paging)) {
    for (const field of ['next', 'prev', 'sortAction']) {
      checkAction({ walk, ref: node.paging[field], path: `${path}.paging.${field}` });
    }
  }

  const rows: unknown[] = Array.isArray(node.rows) ? node.rows : [];

  rows.forEach((row, index) => {
    const at = `${path}.rows.${isRecord(row) ? (pathId(row.id) ?? String(index)) : String(index)}`;

    for (const place of rowButtons({ row, at })) walk.pending.push(place);
  });
}

/** The buttons of a table row: they are never inside a `confirm`. */
function rowButtons(params: { row: unknown; at: string }): Pending[] {
  const { row, at } = params;

  return isRecord(row)
    ? placesIn({ list: row.actions, path: `${at}.actions`, confirmed: false })
    : [];
}

/** Looks at one node: what it names, then what lies inside it. */
function visit(params: { walk: Walk; item: Pending }): void {
  const { walk, item } = params;
  const { node, path, confirmed } = item;

  if (!isRecord(node)) return;

  checkInteraction({ walk, node, path, confirmed });

  if (node.type === 'table') checkTable({ walk, node, path });

  if (node.type === 'log') checkSource({ walk, source: node.source, path: `${path}.source` });

  for (const place of childPlaces({ node, path, confirmed }).toReversed()) walk.pending.push(place);
}

/**
 * What a normalised component tree (or a table's rows, as `append` adds them) uses that the
 * extension may not: an action it does not serve (`undeclared_action`), a `danger` button that is
 * not the child of a `confirm` (`danger_without_confirm`) and an entries source on a node that is
 * not its own (`source_not_owned`; a `node-output` source is any node's, as the data is already
 * served to every reader). Paths are the authored ones: the normaliser rewrites a component in
 * place, so a component sits where its author wrote it. Iterative, at most `MAX_UI_ISSUES`
 * issues, and expects a tree the wire bounds already hold (or rows within the size the caller
 * checked), since it follows the keys of the catalogue only.
 */
export function undeclaredWireUse(params: {
  node: unknown;
  policy: UiPolicy;
  path: string;
}): UiIssue[] {
  const { node, policy, path } = params;

  return runWalk({ policy, start: [{ node, path, confirmed: false }] });
}

/**
 * Like `undeclaredWireUse`, for the rows an `append` adds to a table: the buttons in each row's
 * `actions`, at `<path>.<index>.actions.<n>`. Rows are not normalised, so only the keys read here
 * are looked at.
 */
export function undeclaredRowUse(params: {
  rows: readonly unknown[];
  policy: UiPolicy;
  path: string;
}): UiIssue[] {
  const { rows, policy, path } = params;
  const start = rows.flatMap((row, index) => rowButtons({ row, at: `${path}.${String(index)}` }));

  return runWalk({ policy, start });
}

/** Visits `start` and everything inside it, in document order, until done or `MAX_UI_ISSUES` issues. */
function runWalk(params: { policy: UiPolicy; start: readonly Pending[] }): UiIssue[] {
  const walk: Walk = { policy: params.policy, issues: [], pending: params.start.toReversed() };

  while (walk.pending.length > 0 && walk.issues.length < MAX_UI_ISSUES) {
    const item = walk.pending.pop();

    if (item) visit({ walk, item });
  }

  return walk.issues.slice(0, MAX_UI_ISSUES);
}
