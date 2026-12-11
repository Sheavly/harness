import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { StoreError } from '@sheavly/core/errors/store.errors';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { HistoryReader } from '@sheavly/runtime/sessions/session-scope.types';
import { UNKNOWN_TOOL_PREFIX } from './sub-agent.constants.js';
import {
  restoredHistoryGonePrompt,
  restoredModelGonePrompt,
  restoredModelNotAllowedPrompt,
  restoredModelUnknownPrompt,
  restoredToolsGonePrompt,
} from './sub-agent-restore.prompt.js';
import type { ModelPin, ReadHistory, RestoredAgent, SubAgentOptions } from './sub-agent.types.js';

/**
 * Reads a restored sub-agent's stored history through the history reader the extension holds
 * (`history:read`): as the session that started it, which owns the branch the sub-agent is in. The
 * log is already repaired when the conversation was reopened, so a call with no result is not
 * here. Nothing for a session the reader does not know.
 */
export function readHistoryVia(history: HistoryReader): ReadHistory {
  return async ({ parent, session }) => {
    const log = history.log({ sessionId: parent, target: session });

    if (!log) return undefined;

    const entries: HistoryMessage[] = [];

    for await (const record of log.read()) entries.push(record.entry);

    return entries;
  };
}

/**
 * The names of the tools the assistant messages of `history` called, leaving out a call the loop
 * answered as an unknown tool: a name the model made up was never a tool this sub-agent had.
 */
export function calledToolNames(history: readonly HistoryMessage[]): Set<string> {
  const unknown = new Set<string>();

  for (const message of history) {
    const answeredUnknown =
      message.role === 'tool' &&
      message.isError &&
      typeof message.content === 'string' &&
      message.content.startsWith(UNKNOWN_TOOL_PREFIX);

    if (answeredUnknown) {
      unknown.add(`${message.toolCallId}\n${message.content.slice(UNKNOWN_TOOL_PREFIX.length)}`);
    }
  }

  const names = new Set<string>();

  for (const message of history) {
    if (message.role !== 'assistant') continue;

    for (const call of message.toolCalls) {
      if (!unknown.has(`${call.id}\n${call.name}`)) names.add(call.name);
    }
  }

  return names;
}

/** The node id `control` takes for `child`: its node one level below the session that started it. */
export function nodeIdOf(params: { options: SubAgentOptions; child: RestoredAgent }): string {
  const { options, child } = params;
  const found = options.scopes.nodes
    .list({ sessionId: child.parentId, filter: { depth: 1 } })
    .find((each) => each.node.sessionId === child.id);

  return found?.node.id ?? child.id;
}

/**
 * The provider a restored sub-agent runs on: the model it was stored on, when the app can select
 * one (`selectProvider` answers nothing for a model that is gone). Throws a `ToolCallError`
 * (`unavailable`) when no model was stored, when that model is gone or when the selector throws,
 * and never falls back to another.
 */
export function selectedFor(params: {
  options: SubAgentOptions;
  child: RestoredAgent;
  pin?: ModelPin;
}) {
  const { options, child, pin } = params;

  const allows = options.models?.allows;

  // Nothing to judge or select: the app neither restricts the models nor picks them.
  if (!allows && !options.selectProvider) return { provider: options.provider };

  const id = nodeIdOf({ options, child });

  if (!pin) {
    throw new ToolCallError({ reason: 'unavailable', message: restoredModelUnknownPrompt(id) });
  }

  // A restriction is judged before the selector, and even without one, so an app that restricts
  // the models cannot run a restored sub-agent on one that is not allowed.
  if (allows && !allows(pin.modelId)) {
    throw new ToolCallError({
      reason: 'unavailable',
      message: restoredModelNotAllowedPrompt({ id, modelId: pin.modelId }),
    });
  }

  if (!options.selectProvider) return { provider: options.provider };

  const selected = trySelect({ select: options.selectProvider, pin });

  if (selected) return selected;

  throw new ToolCallError({
    reason: 'unavailable',
    message: restoredModelGonePrompt({ id, modelId: pin.modelId }),
  });
}

/**
 * What the app's selector answers for `pin`; nothing when it throws, which is the same as a model
 * that is gone (its message may name a key or a path, so it is not told). Only an `Error` is
 * taken as that; anything else thrown is not ours to read and goes on.
 */
function trySelect(params: {
  select: NonNullable<SubAgentOptions['selectProvider']>;
  pin: ModelPin;
}) {
  try {
    return params.select(params.pin);
  } catch (caughtError) {
    if (!(caughtError instanceof Error)) throw caughtError;

    return undefined;
  }
}

/** The stored history of `child`, or a `ToolCallError` (`unavailable`) when it cannot be read. */
export async function historyOf(params: {
  options: SubAgentOptions;
  child: RestoredAgent;
  readHistory: ReadHistory;
}): Promise<readonly HistoryMessage[]> {
  const { options, child, readHistory } = params;

  try {
    const read = await readHistory({ parent: child.parentId, session: child.id });

    if (read) return read;
  } catch (caughtError) {
    // Only the store's own failures are told below, in words of ours: its message may name a path.
    if (!(caughtError instanceof StoreError)) throw caughtError;
  }

  throw new ToolCallError({
    reason: 'unavailable',
    message: restoredHistoryGonePrompt(nodeIdOf({ options, child })),
  });
}

/**
 * Throws a `ToolCallError` (`unavailable`) naming the tools `called` that `available` no longer
 * has: a restored sub-agent is never run with fewer tools than its history used.
 */
export function assertToolsAvailable(params: {
  options: SubAgentOptions;
  child: RestoredAgent;
  called: ReadonlySet<string>;
  available: ReadonlySet<string>;
}): void {
  const { options, child, called, available } = params;
  const missing = [...called].filter((name) => !available.has(name));

  if (missing.length === 0) return;

  throw new ToolCallError({
    reason: 'unavailable',
    message: restoredToolsGonePrompt({ id: nodeIdOf({ options, child }), names: missing }),
  });
}
