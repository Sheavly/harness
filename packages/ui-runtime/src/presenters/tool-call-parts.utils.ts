import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { Child } from '@sheavly/ui/builders/builders.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { harnessAction } from './harness-action.utils.js';
import { COMMAND_TOOLS, MAX_SHOWN_INPUT_CHARS } from './presenters.constants.js';
import type { CompletedToolCall, RunningToolCall, ToolCallPlace } from './presenters.types.js';
import { shownNotes, shownText } from './shown-text.utils.js';
import { textBlock } from './text-block.utils.js';

/** Whether the tool's output is a node's, so the view binds to it and never holds it. */
function isCommandTool(item: CompletedToolCall): boolean {
  return (COMMAND_TOOLS as readonly string[]).includes(item.name);
}

/** The node whose output the call has: the one its task is, or the one the caller found for it. */
function outputNodeOf(params: {
  item: CompletedToolCall;
  context: ToolCallPlace;
}): NodeId | undefined {
  const { item, context } = params;

  return item.task?.nodeId ?? context.node;
}

/** How long a finished call took, in the unit a person reads: milliseconds, seconds, then minutes. */
export function durationText(milliseconds: number): string {
  const whole = Math.max(0, Math.round(milliseconds));

  if (whole < 1000) return `${String(whole)} ms`;

  const seconds = whole / 1000;

  if (seconds < 60) return `${seconds.toFixed(1)} s`;

  return `${String(Math.floor(seconds / 60))} min ${String(Math.round(seconds % 60))} s`;
}

/** What became of the call, in a word: the item's own ending first, then its task or result. */
export function stateOf(item: CompletedToolCall): string {
  if (item.reason !== 'completed') return item.reason;

  if (item.task !== undefined) {
    return item.task.info.status === 'completed' ? 'done' : item.task.info.status;
  }

  return item.result?.isError === true ? 'error' : 'done';
}

/** The call's input as collapsed JSON, bounded; or the size of an input that was too large to keep. */
export function inputParts(item: CompletedToolCall): Child[] {
  if (item.omitted?.input !== undefined) {
    return [
      ui.text({
        content: `The input was too large to keep (${String(item.omitted.input)} characters).`,
        tone: 'muted',
      }),
    ];
  }

  if (item.input === undefined) return [];

  const shown = shownText({
    text: JSON.stringify(item.input, null, 2),
    maxChars: MAX_SHOWN_INPUT_CHARS,
    multiline: true,
  });

  return [
    ui.section(
      { id: 'input', title: 'Input', level: 3, collapsible: 'closed' },
      ui.code({ id: 'input-json', language: 'json', text: shown.text }),
      ...shownNotes({ shown, what: 'input' }).map((content) =>
        ui.text({ content, tone: 'muted', size: 'small' }),
      ),
    ),
  ];
}

/**
 * Where a command's output is: a log bound to its node, followed while the task runs. The output
 * is never in the view: a call with no known node says its output is not here.
 */
function boundOutputParts(params: { item: CompletedToolCall; node: NodeId | undefined }): Child[] {
  const { item, node } = params;

  if (node === undefined) {
    return [
      ui.text({
        content: 'Its output is not bound: no node is known for this call.',
        tone: 'muted',
      }),
    ];
  }

  // No link to the node: a UI always shows a link's destination, which for a node is its internal
  // address, and the reader has the node's output right here.
  return [
    ui.log({
      id: 'output',
      title: 'Output',
      source: { kind: 'node-output', node },
      follow: item.task?.info.status === 'running',
    }),
  ];
}

/**
 * What a call that has not ended shows of its output: a command's is the log bound to its node,
 * followed; before the node is known, or for a tool that is not a command, a line that says it is
 * working.
 */
export function runningOutputParts(params: {
  started: RunningToolCall;
  node: NodeId | undefined;
}): Child[] {
  const { started, node } = params;

  if (!(COMMAND_TOOLS as readonly string[]).includes(started.name) || node === undefined) {
    return [ui.text({ content: 'Working…', tone: 'muted' })];
  }

  return [
    ui.log({ id: 'output', title: 'Output', source: { kind: 'node-output', node }, follow: true }),
  ];
}

/** A tool's result as prose, or the size of one that was too large to keep. */
function resultParts(params: { item: CompletedToolCall; plain: boolean }): Child[] {
  const { item, plain } = params;

  if (item.omitted?.result !== undefined) {
    return [
      ui.text({
        content: `The result was too large to keep (${String(item.omitted.result)} characters).`,
        tone: 'muted',
      }),
    ];
  }

  if (item.result === undefined) return [];

  return [
    ui.section(
      { id: 'result', title: item.result.isError ? 'Error' : 'Result', level: 3 },
      ...textBlock({ part: 'result-text', text: item.result.content, what: 'result', plain }),
    ),
  ];
}

/**
 * What the call produced. A command's output is bound to its node and never inlined, whatever its
 * result holds; any other tool's result is prose, through the same markdown rule as a reply.
 */
export function producedParts(params: {
  item: CompletedToolCall;
  context: ToolCallPlace;
  plain: boolean;
}): Child[] {
  const { item, context, plain } = params;
  const node = outputNodeOf({ item, context });

  if (isCommandTool(item) || item.task !== undefined) return boundOutputParts({ item, node });

  return resultParts({ item, plain });
}

/** The buttons of the card: stop a task that is still running. */
export function cardActions(item: CompletedToolCall): ReturnType<typeof ui.button>[] {
  if (item.task?.info.status !== 'running') return [];

  return [
    ui.button({
      id: 'cancel',
      label: 'Cancel',
      style: 'subtle',
      action: harnessAction({ name: 'cancel-node', payload: { node: item.task.nodeId } }),
    }),
  ];
}
