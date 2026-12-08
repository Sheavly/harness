import type { Hook } from '@sheavly/core/hook/hook.types';
import type { RecordedAction } from '../action/action.types.js';
import { ContributionCollisionError } from '../errors/extension.errors.js';
import type { ContributionKind } from '../extension/extension.types.js';
import { BASE_INSTRUCTIONS_SECTION } from '../instructions/instructions.constants.js';
import type {
  CheckedEntry,
  ContributedBy,
  ContributionSnapshot,
  MergedContributions,
  RecordedHook,
} from './extension-host.types.js';
import { orderHooks } from './hook-order.utils.js';

/**
 * Keeps each name's owner, and throws a `ContributionCollisionError` naming both extensions when a
 * second one brings the same name. Contributions of one kind never shadow each other.
 */
function mergeNamed<TEntry extends { name: string }>(params: {
  contribution: ContributionKind;
  lists: readonly { extension: string; entries: readonly TEntry[] }[];
}): TEntry[] {
  const { contribution, lists } = params;
  const owners = new Map<string, string>();
  const merged: TEntry[] = [];

  for (const { extension, entries } of lists) {
    for (const entry of entries) {
      const first = owners.get(entry.name);

      if (first !== undefined) {
        throw new ContributionCollisionError({
          contribution,
          contributionName: entry.name,
          first,
          second: extension,
        });
      }

      owners.set(entry.name, extension);
      merged.push(entry);
    }
  }

  return merged;
}

/**
 * The hooks of every extension, in activation order and then placed by their `before`/`after`
 * (see `orderHooks`). Two hooks with one name collide first, naming both extensions.
 */
function mergeHooks(
  lists: readonly { extension: string; entries: readonly CheckedEntry<RecordedHook>[] }[],
): Hook[] {
  const named = mergeNamed({ contribution: 'hook', lists });

  return orderHooks(named.map(({ item }) => item));
}

/**
 * The attachment types, or the attachment fitters, of every extension, in activation order. Two
 * with one name collide, and so do two that take one media type (one may not list a media type
 * twice either), each naming both extensions, so no file is read, or fitted, by whichever came
 * first.
 */
function mergeOwningMediaTypes<
  TItem extends { name: string; mediaTypes: readonly string[] },
>(params: {
  contribution: 'attachment type' | 'attachment fitter';
  lists: readonly { extension: string; entries: readonly CheckedEntry<TItem>[] }[];
}): TItem[] {
  const { contribution, lists } = params;
  const named = mergeNamed({ contribution, lists });

  mergeNamed({
    contribution: 'media type',
    lists: lists.map(({ extension, entries }) => ({
      extension,
      entries: entries.flatMap(({ item }) => item.mediaTypes.map((name) => ({ name }))),
    })),
  });

  return named.map(({ item }) => item);
}

/**
 * The actions of every extension, each with the extension that serves it. A name is unique within
 * its extension (two of one name collide, naming the extension twice), and two extensions cannot
 * share one, since the graph refuses a repeated extension name; the key is `<extension>/<name>`.
 */
function mergeActions(contributed: readonly ContributedBy[]): RecordedAction[] {
  const lists = contributed.map(({ extension, snapshot }) => ({
    extension,
    entries: snapshot.actions.map(({ name, item }) => ({
      name: `${extension}/${name}`,
      action: Object.freeze({ ...item, extension }),
    })),
  }));

  return mergeNamed({ contribution: 'action', lists }).map(({ action }) => action);
}

/**
 * The one replacement base, or `undefined` when no extension holds it. A second extension that
 * brings one collides with the first, naming both, whatever their order.
 */
function mergeBase(contributed: readonly ContributedBy[]): string | undefined {
  const lists = contributed.map(({ extension, snapshot }) => ({
    extension,
    entries:
      snapshot.baseInstructions === undefined
        ? []
        : [
            {
              name: BASE_INSTRUCTIONS_SECTION,
              original: snapshot.baseInstructions,
              item: snapshot.baseInstructions,
            },
          ],
  }));

  return mergeNamed({ contribution: 'base instructions', lists })[0]?.item;
}

/**
 * Every extension's checked contributions (see `snapshotContributions`) as one list per kind, in
 * the order given (activation order); hooks are then placed by their constraints. Names are the
 * ones recorded at the check. Two contributions of one kind with the same name throw, naming
 * both extensions; hooks placed in a cycle throw a `HookOrderError`.
 */
export function mergeContributions(contributed: readonly ContributedBy[]): MergedContributions {
  const listsOf = <TEntry extends { name: string }>(
    pick: (snapshot: ContributionSnapshot) => readonly TEntry[],
  ) => contributed.map(({ extension, snapshot }) => ({ extension, entries: pick(snapshot) }));

  return {
    tools: mergeNamed({ contribution: 'tool', lists: listsOf((s) => s.tools) }).map(
      ({ item }) => item,
    ),
    hooks: mergeHooks(listsOf((s) => s.hooks)),
    instructions: Object.freeze(
      mergeNamed({ contribution: 'instruction', lists: listsOf((s) => s.instructions) }).map(
        ({ item }) => item,
      ),
    ),
    baseInstructions: mergeBase(contributed),
    baseInstructionsBy: contributed.find(({ snapshot }) => snapshot.baseInstructions !== undefined)
      ?.extension,
    workKinds: mergeNamed({ contribution: 'work kind', lists: listsOf((s) => s.workKinds) }).map(
      ({ item }) => item,
    ),
    attachmentTypes: mergeOwningMediaTypes({
      contribution: 'attachment type',
      lists: listsOf((s) => s.attachmentTypes),
    }),
    attachmentFitters: mergeOwningMediaTypes({
      contribution: 'attachment fitter',
      lists: listsOf((s) => s.attachmentFitters),
    }),
    events: mergeNamed({ contribution: 'event', lists: listsOf((s) => s.events) }).map(
      ({ item }) => item,
    ),
    notices: mergeNamed({ contribution: 'notice', lists: listsOf((s) => s.notices) }).map(
      ({ item }) => item,
    ),
    nodeKinds: mergeNamed({
      contribution: 'node kind',
      lists: listsOf((s) => s.recorded.nodeKinds),
    }),
    entries: mergeNamed({
      contribution: 'entry type',
      lists: listsOf((s) => s.recorded.entries),
    }),
    actions: mergeActions(contributed),
  };
}
