import { ui } from '@sheavly/ui/builders/builders.utils';
import { MAX_SHOWN_LINE_CHARS, VIEW_KEYS } from './presenters.constants.js';
import type { PresentedView, CompletedToolCall, ToolCallPlace } from './presenters.types.js';
import { presentedView, presentSafely, viewKeyOf } from './presented-view.utils.js';
import { shownTitle } from './shown-text.utils.js';
import { cardActions, inputParts, producedParts, stateOf } from './tool-call-parts.utils.js';

/** The card's title: the tool and what the call says it does, both a model's words. */
function titleOf(item: CompletedToolCall): string {
  const name = shownTitle({ text: item.name, maxChars: MAX_SHOWN_LINE_CHARS });
  const description = shownTitle({ text: item.description, maxChars: MAX_SHOWN_LINE_CHARS });

  return description === '' ? name : `${name}: ${description}`;
}

/**
 * A tool call item as a transcript card: its state, its input collapsed, and what it produced. A
 * command's output is a `log` bound to its node (`context.node`, or the node of the task the call
 * launched), never text in the view; any other tool's result goes through the markdown rule like a
 * reply, and is plain text with a note where the rule refuses it. A launched task that still runs
 * offers `cancel-node`. Pure; never throws: an item that is not what it claims to be (an input
 * that cannot be written as JSON, a missing name) is a view that says it could not be shown.
 */
export function presentToolCall(params: {
  item: CompletedToolCall;
  context?: ToolCallPlace;
}): PresentedView {
  return presentSafely({
    kind: VIEW_KEYS.toolCall,
    surface: 'transcript',
    idOf: () => params.item.id,
    present: () => toolCallView(params),
  });
}

/** The card itself, which throws on an item that is not a tool call item: `presentToolCall` guards it. */
function toolCallView(params: { item: CompletedToolCall; context?: ToolCallPlace }) {
  const { item, context = {} } = params;
  const took = item.result?.durationMs ?? item.task?.durationMs;
  const actions = cardActions(item);

  return presentedView({
    key: viewKeyOf({ kind: VIEW_KEYS.toolCall, name: item.id }),
    surface: 'transcript',
    build: (plain) =>
      ui.section(
        {
          id: 'call',
          title: titleOf(item),
          ...(actions.length > 0 && { actions }),
        },
        ui.kv({
          items: [
            { label: 'State', value: stateOf(item) },
            ...(took === undefined ? [] : [{ label: 'Took', value: `${String(took)} ms` }]),
          ],
        }),
        ...inputParts(item),
        ...producedParts({ item, context, plain }),
      ),
  });
}
