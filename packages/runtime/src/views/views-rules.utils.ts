import { StoreError } from '@sheavly/core/errors/store.errors';
import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import type { ViewsChannelEntry } from '@sheavly/protocol/views/views.types';
import {
  applyViewEntry,
  emptyViews,
  sameOwner,
  viewsSnapshotOf,
} from '@sheavly/protocol/views/views.utils';
import type { OwnerSpent, ViewsStored } from './views.types.js';
import { entryCost } from './views-entries.utils.js';

/** What the entries of one owner have used so far, with `entry` counted: one more, and its bytes. */
function spentWith(params: {
  spent: readonly OwnerSpent[];
  entry: ViewsChannelEntry;
}): OwnerSpent[] {
  const { spent, entry } = params;

  if (entry.type !== 'view_put' && entry.type !== 'view_patch' && entry.type !== 'view_removed') {
    return [...spent];
  }

  const cost = entryCost(entry);
  const isOwner = sameOwner(entry.owner);
  const held = spent.find(({ owner }) => isOwner(owner));

  if (!held) return [...spent, { owner: entry.owner, entries: 1, bytes: cost }];

  return spent.map((each) =>
    each === held ? { ...held, entries: held.entries + 1, bytes: held.bytes + cost } : each,
  );
}

/**
 * Folds one stored entry into what the views channel builds: the views (`applyViewEntry`, the
 * protocol's one rule) and what each owner has written. An entry the fold refuses is one the
 * registry never writes, so it is a damaged log: it fails the way a damaged entry does, which
 * ends the channel when it is being written and is told once when a reopened one is read.
 */
function foldStored(params: { view: ViewsStored; entry: ViewsChannelEntry }): ViewsStored {
  const { view, entry } = params;
  const folded = applyViewEntry({ views: view.views, entry });

  if (!folded.ok) {
    throw new StoreError({
      reason: 'invalid',
      message: `The ${VIEWS_CHANNEL_NAME} channel holds an entry its fold refuses (${folded.refusal.code})`,
    });
  }

  return { views: folded.views, spent: spentWith({ spent: view.spent, entry }) };
}

/**
 * What makes the views channel the channel it is, for whatever stores or reads it: its name, the
 * contract its entries keep, the views before any entry, the one rule from an entry to the views
 * (and to what each owner has written, which the budgets need after a reopen), and how a snapshot
 * is made of them. `empty` is made when it is read, so each user takes a state of its own.
 */
export const viewsChannelRules = {
  name: VIEWS_CHANNEL_NAME,
  schema: viewsChannelEntrySchema,
  get empty(): ViewsStored {
    return { views: emptyViews(), spent: [] };
  },
  apply: foldStored,
  snapshotOf: ({ view, cursor, at }: { view: ViewsStored; cursor: string; at: number }) =>
    viewsSnapshotOf({ views: view.views, cursor, at }),
} as const;
