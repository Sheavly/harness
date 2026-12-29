import { ui } from '@sheavly/ui/builders/builders.utils';
import { MAX_SHOWN_LINE_CHARS, VIEW_KEYS } from './presenters.constants.js';
import type {
  PresentedView,
  CompletedToolCall,
  RunningToolCall,
  ToolCallPlace,
} from './presenters.types.js';
import { presentedView, presentSafely, viewKeyOf } from './presented-view.utils.js';
import { shownTitle } from './shown-text.utils.js';
import { harnessAction } from './harness-action.utils.js';
import {
  cardActions,
  durationText,
  inputParts,
  producedParts,
  runningOutputParts,
  stateOf,
} from './tool-call-parts.utils.js';

/** The card's title: the tool and what the call says it does, both a model's words. */
function titleOf(item: RunningToolCall): string {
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

/**
 * A tool call that has started and not ended, as the same card its completed item replaces (same
 * key): its state is `running`, and a command's output is the `log` bound to its node, followed,
 * once the caller has found the node (`context.node`), which is when the output can stream. The
 * node can be stopped from the card. Pure; never throws.
 */
export function presentRunningToolCall(params: {
  started: RunningToolCall;
  context?: ToolCallPlace;
}): PresentedView {
  return presentSafely({
    kind: VIEW_KEYS.toolCall,
    surface: 'transcript',
    idOf: () => params.started.id,
    present: () => runningCardView(params),
  });
}

function runningCardView(params: { started: RunningToolCall; context?: ToolCallPlace }) {
  const { started, context = {} } = params;
  const { node } = context;

  return presentedView({
    key: viewKeyOf({ kind: VIEW_KEYS.toolCall, name: started.id }),
    surface: 'transcript',
    build: () =>
      ui.section(
        {
          id: 'call',
          title: titleOf(started),
          ...(node !== undefined && {
            actions: [
              ui.button({
                id: 'cancel',
                label: 'Cancel',
                style: 'subtle',
                action: harnessAction({ name: 'cancel-node', payload: { node } }),
              }),
            ],
          }),
        },
        ui.kv({ items: [{ label: 'State', value: 'running' }] }),
        ...runningOutputParts({ started, node }),
      ),
  });
}

/** The card itself, which throws on an item that is not a tool call item: `presentToolCall` guards it. */
function toolCallView(params: { item: CompletedToolCall; context?: ToolCallPlace }) {
  const { item, context = {} } = params;
  // A task that still runs has taken no time yet worth saying: only a finished call has a duration.
  const running = item.task?.info.status === 'running';
  const took = running ? undefined : (item.result?.durationMs ?? item.task?.durationMs);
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
            ...(took === undefined ? [] : [{ label: 'Took', value: durationText(took) }]),
          ],
        }),
        ...inputParts(item),
        ...producedParts({ item, context, plain }),
      ),
  });
}
