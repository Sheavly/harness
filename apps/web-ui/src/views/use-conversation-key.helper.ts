import { useState } from 'react';
import type { ConversationViewsProps } from './views.types.js';

/**
 * A key that changes when the conversation does: when `id`, `client` or the `feed` given is another one than before
 * (a new feed is a new session, as after Reconnect: the old runtime and its watch go at once, and none
 * of what it drew, an approval's live buttons included, stays until the new one is filled).
 * The part of the page that holds a runtime, its feed and its loader is keyed by it, so another
 * conversation starts that part over: the old runtime is closed and its watch aborted when React
 * unmounts it, and nothing drawn or fetched for the old conversation can outlive it. (A new client
 * for the same id starts over as well: it may be another session or another server.) It is not the
 * rule of a width change, which keeps the old runtime of the SAME conversation until the new one
 * is filled. State set while rendering is how React is told to derive a value from changed props.
 */
export function useConversationKey(params: ConversationViewsProps): string {
  const { client, id, feed } = params;
  const [held, setHeld] = useState({ client, id, feed, generation: 0 });

  if (held.client !== client || held.id !== id || held.feed !== feed) {
    setHeld({ client, id, feed, generation: held.generation + 1 });
  }

  return `${held.id}#${String(held.generation)}`;
}
