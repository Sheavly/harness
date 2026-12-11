import { escapedLine } from '@sheavly/core/text/text.utils';

/**
 * What a message to a sub-agent that was restored from a stored conversation answers when the model
 * it was running on is no longer available. The model id is configuration, shown as data on one
 * escaped line. Nothing was started and the sub-agent was not moved to another model.
 */
export function restoredModelGonePrompt(params: { id: string; modelId: string }): string {
  return (
    `Node ${params.id} was restored from a stored conversation, and the model it ran on ` +
    `(${escapedLine(params.modelId)}) is no longer available, so it was not run and no task was ` +
    `started. It keeps its history and was not moved to another model. Start a new sub-agent ` +
    `with start_agent for this work.`
  );
}

/**
 * What a message to a restored sub-agent answers when the model it ran on is not one a sub-agent
 * may run on here now (the allowed models changed since it was stored). The model id is
 * configuration, shown as data on one escaped line. Nothing was started and the sub-agent was not
 * moved to another model.
 */
export function restoredModelNotAllowedPrompt(params: { id: string; modelId: string }): string {
  return (
    `Node ${params.id} was restored from a stored conversation, and the model it ran on ` +
    `(${escapedLine(params.modelId)}) is not one a sub-agent may run on here now, so it was not ` +
    `run and no task was started. It keeps its history and was not moved to another model. ` +
    `Start a new sub-agent with start_agent for this work.`
  );
}

/**
 * What a message to a restored sub-agent answers when no model was stored for it, so there is none
 * to run it on. Nothing was started and it was not run on the model that is active now.
 */
export function restoredModelUnknownPrompt(id: string): string {
  return (
    `Node ${id} was restored from a stored conversation, and no model was stored for it, so it ` +
    `was not run and no task was started. It keeps its history and was not run on another ` +
    `model. Start a new sub-agent with start_agent for this work.`
  );
}

/**
 * What a second message to a restored sub-agent answers while the first is still starting its run:
 * the first message's run is the one that goes ahead.
 */
export function restoredAlreadyStartingPrompt(id: string): string {
  return (
    `Node ${id} was restored from a stored conversation, and an earlier message is already ` +
    `starting its next run, so this message was not sent and no task was started for it. Wait for ` +
    `that run's report, then message the sub-agent again.`
  );
}

/**
 * What a message to a restored sub-agent answers when tools its stored history called are no
 * longer available. The names are tool names, shown as data on one escaped line each. Nothing was
 * started, and the sub-agent was not given fewer tools.
 */
export function restoredToolsGonePrompt(params: { id: string; names: readonly string[] }): string {
  const names = params.names.map((name) => escapedLine(name)).join(', ');

  return (
    `Node ${params.id} was restored from a stored conversation, and tools its history used are ` +
    `no longer available (${names}), so it was not run and no task was started. It keeps its ` +
    `history and was not given fewer tools. Start a new sub-agent with start_agent for this work.`
  );
}

/** What a message to a restored sub-agent answers when its stored history cannot be read. */
export function restoredHistoryGonePrompt(id: string): string {
  return (
    `Node ${id} was restored from a stored conversation, and its stored history cannot be read, ` +
    `so it was not run and no task was started. Start a new sub-agent with start_agent for this ` +
    `work.`
  );
}
