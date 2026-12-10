import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { SessionRef } from '@sheavly/protocol/session/session.types';
import { launcherFor } from './sub-agent-launch.helper.js';
import {
  assertToolsAvailable,
  calledToolNames,
  historyOf,
  nodeIdOf,
  selectedFor,
} from './sub-agent-restore.helper.js';
import { restoredAlreadyStartingPrompt } from './sub-agent-restore.prompt.js';
import { pinProvider } from './sub-agent-tools.helper.js';
import type {
  ReadHistory,
  RestoredAgent,
  ResumableAgent,
  SubAgentOptions,
  SubAgentRunStart,
  ToolsOf,
} from './sub-agent.types.js';

type RestoreParams = {
  options: SubAgentOptions;
  child: RestoredAgent;
  readHistory: ReadHistory;
  toolsOf: ToolsOf;
};

/**
 * What a restored sub-agent needs to run again, made at its first message from its stored history
 * and the model it was stored on: `check` throws a `ToolCallError` (`unavailable`) when a tool the
 * history called is no longer there, and `launch` starts the run. The provider and the history are
 * fixed here; the tools and hooks are read from `options` again at every message and run, so what
 * is shared or revoked while it is idle applies.
 */
async function prepareRun(params: RestoreParams) {
  const { options, child, readHistory, toolsOf } = params;
  const stored = options.scopes.sessions.get(child.id);
  const pin = stored?.modelId ? { modelId: stored.modelId, effort: stored.effort } : undefined;
  const selected = selectedFor({ options, child, ...(pin && { pin }) });
  const history = await historyOf({ options, child, readHistory });
  // Keeps the live `tools` and `hooks` getters of `options` (a spread would read them once here).
  const own = pinProvider({ options, selected });
  const tools = () => toolsOf({ own, nested: own, child });
  const called = calledToolNames(history);

  return {
    check: () =>
      assertToolsAvailable({
        options,
        child,
        called,
        available: new Set(tools().map(({ name }) => name)),
      }),
    launch: launcherFor({
      wiring: options.scopes,
      options: own,
      child,
      title: stored?.title ?? child.id,
      tools,
      seed: history,
    }),
  };
}

/**
 * The way to run restored sub-agent `child` again: prepared on the first message, then reused. One
 * start at a time: a message that comes while another is still starting is refused, since that
 * one's run is the one that goes ahead.
 */
function resumeOf(params: RestoreParams): ResumableAgent['start'] {
  let prepared: ReturnType<typeof prepareRun> | undefined;
  let starting = false;

  return async (run: SubAgentRunStart) => {
    if (starting) {
      throw new ToolCallError({
        reason: 'unavailable',
        message: restoredAlreadyStartingPrompt(nodeIdOf(params)),
      });
    }

    starting = true;

    try {
      // Not kept when it fails: the model or the history may be there at the next message.
      prepared ??= prepareRun(params).catch((caughtError: unknown) => {
        prepared = undefined;
        throw caughtError;
      });

      const ready = await prepared;

      // Before any task starts, and on every message: the tools can change while the agent is idle.
      ready.check();

      return ready.launch(run);
    } finally {
      starting = false;
    }
  };
}

/**
 * Remembers how to run each sub-agent a reopened conversation went on with (`restored`, idle), so
 * `control` can message it like one `start_agent` started: nothing is built until its first
 * message, which reads its stored history (`readHistory`), selects the model it was stored on and
 * builds the tools it gets now (`toolsOf`). The message that wakes it gets a `ToolCallError`
 * (`unavailable`) when no model was stored, that model or a tool its history called is gone, or
 * the history itself is, and no task is started. Nothing is remembered without `options.resumes`.
 */
export function rememberRestored(params: {
  options: SubAgentOptions;
  restored: readonly SessionRef[];
  readHistory: ReadHistory;
  toolsOf: ToolsOf;
}): void {
  const { options, restored, readHistory, toolsOf } = params;

  for (const child of restored) {
    if (!('parentId' in child)) continue;

    options.resumes?.remember({
      id: child.id,
      agent: {
        parent: child.parentId,
        start: resumeOf({ options, child, readHistory, toolsOf }),
      },
    });
  }
}
