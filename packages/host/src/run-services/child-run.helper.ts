import type { RunAttachments } from '@sheavly/core/attachment/attachment.types';
import type {
  RunChildParams,
  RunChildResult,
} from '@sheavly/extension/run-services/run-services.types';
import type { RunOutcome, SessionRef } from '@sheavly/protocol/session/session.types';
import { runOutcomeSchema } from '@sheavly/protocol/session/session.validator';
import type { NodeChannelWriter } from '@sheavly/runtime/nodes/node-channel-writer.service';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TASK_INTERRUPT_REASON } from '@sheavly/runtime/tasks/tasks.constants';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { noteChildRunStarted } from './child-task.helper.js';
import type { RunLoop } from './run-services.types.js';

/**
 * Runs the loop for `child`, a session the scope started, with the run's full registries, which
 * the extension never holds. The history is kept before the run (a crash mid-run does not lose
 * what the agent was asked), by the loop after each turn, and with the whole of it when the run
 * returns. The child's tasks are stopped however the run ends: its parent's and siblings' share
 * the registry and stay.
 */
export async function runChildLoop(params: {
  runLoop: RunLoop;
  registry: SessionRegistry;
  tasks: TaskRegistry;
  child: SessionRef;
  run: Omit<RunChildParams, 'child'>;
  /** The parent run's attachment types and store: the child shares them, so references carry over. */
  attachments?: RunAttachments | undefined;
  /** The conversation's node channels: the child's channel is told what it was asked. */
  channels?: NodeChannelWriter | undefined;
}): Promise<RunChildResult> {
  const { runLoop, registry, tasks, child, run, attachments, channels } = params;
  const { provider, tools, hooks, instructions, messages, signal, summary, keepHistory, onRunEnd } =
    run;

  keepHistory?.(messages);
  noteChildRunStarted({ channels, registry, child, messages });

  // A child that stayed idle after an earlier run takes this one the way the main agent takes its
  // next prompt.
  if (registry.get(child.id)?.state === 'idle') registry.resume(child.id);

  let result: RunChildResult;

  try {
    result = await runLoop({
      provider,
      tools,
      hooks,
      instructions,
      messages,
      signal,
      tasks,
      // The loop idles the session when the run ends, as it does the main agent's between prompts;
      // `endUnlessKeptOpen` decides below which runs the child may stay open after.
      keepSession: true,
      session: { registry, ref: child },
      ...(summary && { summary }),
      ...(keepHistory && { keepHistory }),
      ...(attachments && { attachments }),
    });

    keepHistory?.(result.messages);
    endUnlessKeptOpen({ registry, child, reason: result.reason, signal });
  } catch (caughtError) {
    endChildAfterFailure({ registry, child });

    return await endRunAfterFailure({ tasks, child, onRunEnd, failure: caughtError });
  }

  await endRun({ tasks, child, onRunEnd });

  return result;
}

/**
 * A child stays idle, open for another run, after a run that completed, and after one its starter
 * interrupted to correct it (the signal carries `TASK_INTERRUPT_REASON`). One that failed, hit a
 * limit or was cancelled (a cancel is an interruption with no reason) ends as it did before
 * sub-agents could stay: its node ends with the outcome of the run. The policy is here and not in
 * the loop, which idles every session it is asked to keep.
 */
function endUnlessKeptOpen(params: {
  registry: SessionRegistry;
  child: SessionRef;
  reason: string;
  signal: AbortSignal;
}): void {
  const { registry, child, reason, signal } = params;
  const outcome = runOutcomeSchema.safeParse(reason);

  if (outcome.success && keepsOpen({ outcome: outcome.data, signal })) return;

  if (registry.get(child.id)?.state === 'idle') {
    registry.end({ id: child.id, state: outcome.success ? outcome.data : 'failed' });
  }
}

/** Whether a run that ended as `outcome` leaves its child open: it completed, or was interrupted for a correction. */
function keepsOpen(params: { outcome: RunOutcome; signal: AbortSignal }): boolean {
  const { outcome, signal } = params;

  return (
    outcome === 'completed' ||
    (outcome === 'interrupted' && signal.reason === TASK_INTERRUPT_REASON)
  );
}

/**
 * Ends the child as failed when the loop threw before it ended the session itself. The loop idles
 * a session it was asked to keep even when the run failed, so a child left running or idle would
 * hold its node, and a slot of the conversation's bound, for good.
 */
function endChildAfterFailure(params: { registry: SessionRegistry; child: SessionRef }): void {
  const { registry, child } = params;
  const state = registry.get(child.id)?.state;

  if (state === 'running' || state === 'idle') registry.end({ id: child.id, state: 'failed' });
}

/**
 * Ends a run that failed and throws `failure`, always: the run's own error is the one to report,
 * so a failure while ending it (already cancelled what it could) must not replace it.
 */
async function endRunAfterFailure(params: {
  tasks: TaskRegistry;
  child: SessionRef;
  onRunEnd: RunChildParams['onRunEnd'];
  failure: unknown;
}): Promise<never> {
  await Promise.allSettled([endRun(params)]);

  throw params.failure;
}

/**
 * Tells the caller the run ended, then stops the child's tasks. The tasks are stopped even when
 * `onRunEnd` throws, and its error is then thrown.
 */
async function endRun(params: {
  tasks: TaskRegistry;
  child: SessionRef;
  onRunEnd: RunChildParams['onRunEnd'];
}): Promise<void> {
  try {
    // Before the cancel, so the caller stops hearing the child first, as the tool did.
    params.onRunEnd?.();
  } finally {
    await params.tasks.cancelSession(params.child.id);
  }
}
