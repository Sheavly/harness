import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { SubscribeRequest } from '@sheavly/protocol/subscription/subscription.types';
import type { PresenceRegistry } from '../presence/presence-registry.service.js';

/**
 * What a request that follows the views channel is to the conversation's presence: a UI, from the
 * moment its subscription has opened until it closes, with the capabilities it sent (none: it
 * draws the transcript only). Returns `confirm`, which counts it once the subscription opened, and
 * `stop`, which gives it back and is safe to call more than once; a `confirm` after `stop` counts
 * nothing, so no way out of `open` can leave a UI counted that is gone. Both do nothing for a
 * request that does not follow the views channel, which no UI is attached by.
 */
export function holdPresence(params: { presence: PresenceRegistry; request: SubscribeRequest }): {
  confirm: () => void;
  stop: () => void;
} {
  const { presence, request } = params;

  if (!request.subscriptions.some(({ channel }) => channel === VIEWS_CHANNEL_NAME)) {
    return { confirm: () => undefined, stop: () => undefined };
  }

  let state: 'waiting' | 'attached' | 'stopped' = 'waiting';
  let detach: (() => void) | undefined;

  return {
    confirm: () => {
      if (state !== 'waiting') return;

      state = 'attached';
      detach = presence.attach(request.ui);
    },
    stop: () => {
      const wasAttached = state === 'attached';

      state = 'stopped';

      if (wasAttached) detach?.();
    },
  };
}
