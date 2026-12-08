import { MAX_SUBSCRIPTIONS } from '@sheavly/protocol/subscription/subscription.constants';

/**
 * How many entries of each channel `loadEarlier` asks for at a time unless told: a screenful or two
 * of items, far under what a page may be (`MAX_TAIL`), so loading older history is quick.
 */
export const EARLIER_PAGE_ENTRIES = 200;

/** The main agents one request may name: the tree takes one of the channels a request may hold. */
export const MAX_LINEAGE_CHANNELS = MAX_SUBSCRIPTIONS - 1;
