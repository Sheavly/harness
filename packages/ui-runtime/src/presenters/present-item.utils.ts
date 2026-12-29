import type { Item } from '@sheavly/protocol/item/item.types';
import { presentMessage } from './present-message.utils.js';
import { presentToolCall } from './present-tool-call.utils.js';
import { presentSafely } from './presented-view.utils.js';
import { UnknownItemKindError } from './presenters.errors.js';
import type { PresentedView, ToolCallPlace } from './presenters.types.js';

/**
 * The view of one completed item of an agent's channel, or `undefined` for the item that has none:
 * reasoning is opaque state the model needs resent, never something to draw. `context` is for a
 * tool call (the node a foreground command is). Never throws: an item that is not one (no kind,
 * a kind not known) is a view that says it could not be shown, so `undefined` always means
 * reasoning.
 */
export function presentItem(params: {
  item: Item;
  context?: ToolCallPlace;
}): PresentedView | undefined {
  return presentSafely({
    kind: 'item',
    surface: 'transcript',
    idOf: () => params.item.id,
    present: () => viewOfItem(params),
  });
}

/** The view of an item by its kind, which throws on one that is not an item: `presentItem` guards it. */
function viewOfItem(params: { item: Item; context?: ToolCallPlace }): PresentedView | undefined {
  const { item, context } = params;

  switch (item.kind) {
    case 'message':
      return presentMessage(item);
    case 'tool_call':
      return presentToolCall({ item, ...(context !== undefined && { context }) });
    case 'reasoning':
      return undefined;
    default:
      throw new UnknownItemKindError();
  }
}
