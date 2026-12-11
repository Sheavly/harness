import { runTool } from '@sheavly/core/tool/tool.helper';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { Extension, SettingValue } from '@sheavly/extension/extension/extension.types';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { createHarness } from '@sheavly/host/host/host.helper';
import { runServices } from '@sheavly/host/run-services/run-services.helper';
import type {
  AttachmentAccess,
  HistoryAccess,
  RunLoop,
} from '@sheavly/host/run-services/run-services.types';
import type { reopenedHarnessOptions } from '@sheavly/host/testing/reopened-options.fake';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import type { MemoryOutputStore } from '@sheavly/testing/store/memory-output.fake';
import { fakeExtension } from '@sheavly/extension/testing/extension.fake';
import { SUB_AGENT_SHARE_GRANT } from '../agents/agents.constants.js';
import { createAgentsExtension } from '../agents/agents.helper.js';
import type { AgentsExtensionOptions, SubAgentScope } from '../agents/agents.types.js';
import { SUB_AGENTS } from '../agents/agents.utils.js';

/** An extension named `sharer` that holds `sub-agent:share` and calls `share` with its scope while it activates. */
export function sharingExtension(share: (scope: SubAgentScope) => void) {
  return fakeExtension({
    name: 'sharer',
    dependsOn: ['agents'],
    requires: [SUB_AGENTS.name],
    grants: [SUB_AGENT_SHARE_GRANT],
    activate: ({ services }) => {
      share(services.get(SUB_AGENTS));

      return {};
    },
  });
}

/** Activates `agents` (and `extras`) on host services built from a real harness, as an app does. */
export async function activateAgents(params: {
  options?: AgentsExtensionOptions;
  outputs?: MemoryOutputStore;
  extras?: Extension[];
  runSession?: RunLoop;
  /** The conversation's attachment store and types, for the `attachments` run service; none by default. */
  attachmentAccess?: AttachmentAccess;
  /** The conversation's stored histories, for the `history` run service; none by default. */
  historyAccess?: HistoryAccess;
  /** A reopened conversation: what `reopenedHarnessOptions` makes of its sessions. */
  reopened?: ReturnType<typeof reopenedHarnessOptions>;
  /** The user's setting values by name, as the layers decided them; none by default. */
  settings?: Readonly<Record<string, SettingValue>>;
}) {
  const harness = createHarness({
    provider: routedProvider({ go: [say('ok')] }),
    title: 'go',
    ...params.reopened,
  });
  const seen: Parameters<RunLoop>[0][] = [];
  const recording: RunLoop = (options) => {
    seen.push(options);

    return Promise.resolve({ reason: 'completed', messages: options.messages });
  };
  const host = new ExtensionHost({
    extensions: [createAgentsExtension(params.options), ...(params.extras ?? [])],
    ...(params.settings && { settings: params.settings }),
    services: runServices({
      harness,
      outputs: params.outputs,
      runSession: params.runSession ?? recording,
      attachmentAccess: params.attachmentAccess,
      historyAccess: params.historyAccess,
    }),
  });
  const result = await host.activate({ signal: new AbortController().signal });

  return {
    host,
    harness,
    seen,
    tools: result.contributions.tools,
    names: result.contributions.tools.map((tool) => tool.name),
    result,
  };
}

/**
 * Calls the extension's `start_agent` naming `attachments`, and answers the tool's result and the
 * first message the sub-agent's loop was given (none when the call was refused).
 */
export async function startedWithFiles(params: {
  run: Awaited<ReturnType<typeof activateAgents>>;
  attachments: string[];
}) {
  const { run, attachments } = params;
  const start = run.tools.find((tool) => tool.name === 'start_agent')!;
  const result = await runTool({
    tools: [start],
    call: {
      id: callIdSchema.parse('files'),
      name: 'start_agent',
      input: { description: 'd', title: 'Look', task: 'Look at the files.', attachments },
    },
    signal: new AbortController().signal,
    session: run.harness.mainSession,
  });

  if (!result.isError) await run.harness.tasks.nextSettled();

  return { result, first: run.seen[0]?.messages[0] };
}

/**
 * What a sub-agent started through the extension's `start_agent` is given: runs the real tool
 * with a loop that records its options, the one place the shared lists are read.
 */
export async function startedWith(run: Awaited<ReturnType<typeof activateAgents>>) {
  const start = run.tools.find((tool) => tool.name === 'start_agent')!;

  await runTool({
    tools: [start],
    call: {
      id: callIdSchema.parse('probe'),
      name: 'start_agent',
      input: { description: 'd', title: 'Probe', task: 'Look around.' },
    },
    signal: new AbortController().signal,
    session: run.harness.mainSession,
  });
  await run.harness.tasks.nextSettled();

  return { tools: run.seen[0]?.tools ?? [], hooks: run.seen[0]?.hooks ?? [] };
}
