import { MAX_SUBSCRIPTIONS } from '@sheavly/protocol/subscription/subscription.constants';

/** The main agents one request may name: the tree takes one of the channels a request may hold. */
export const MAX_LINEAGE_CHANNELS = MAX_SUBSCRIPTIONS - 1;
