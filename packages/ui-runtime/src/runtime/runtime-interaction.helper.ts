import type { ActionPort } from '../action/action.types.js';
import { ActionDispatcherService } from '../action/action-dispatcher.service.js';
import type { DispatcherParams, HeldView } from '../action/dispatch.types.js';
import { LocalStateService } from '../local/local-state.service.js';
import type { ViewRef } from './runtime.types.js';

/**
 * The local state and the actions of one runtime, wired to each other: a component whose action is
 * in flight is not edited, and editing a field stops showing what was said about it. They share
 * the one view of what is held (`heldViewOf`), so both read the owner and the index the runtime
 * stamped and neither is told them by a caller.
 */
export function createInteraction(params: {
  heldViewOf: (ref: ViewRef) => HeldView | undefined;
  port: ActionPort | undefined;
  count: (kind: 'refused' | 'failed') => void;
  countThrow: DispatcherParams['onThrow'];
}): { local: LocalStateService; actions: ActionDispatcherService } {
  const { heldViewOf, port, count, countThrow } = params;
  // The two refer to each other: the local state asks the actions, which hold the local state.
  const wired: { dispatcher?: ActionDispatcherService } = {};
  const local = new LocalStateService({
    indexOf: (ref) => heldViewOf(ref)?.index,
    onThrow: (thrown) => {
      countThrow({ kind: 'listenerErrors', thrown });
    },
    isLocked: (ref) => wired.dispatcher?.isPending(ref) === true,
    onFill: (edit) => {
      wired.dispatcher?.clearFieldError(edit);
    },
  });
  const actions = new ActionDispatcherService({
    lookup: heldViewOf,
    local,
    port,
    count,
    onThrow: countThrow,
  });

  wired.dispatcher = actions;

  return { local, actions };
}
