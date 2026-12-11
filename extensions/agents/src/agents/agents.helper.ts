import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension, settingKey } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import {
  ATTACHMENTS,
  BACKGROUND_TASKS,
  CHILD_SESSIONS,
  HISTORY,
  INSTRUCTIONS,
  MODEL,
  NODES,
  OUTPUT_READER,
  SESSION_INFO,
  TASK_CONTROL,
} from '@sheavly/extension/run-services/run-services.utils';
import { createControlTool } from '@sheavly/tools/control/control.tool';
import { createHistoryTools } from '@sheavly/tools/history/history.tool';
import { createNodeTools } from '@sheavly/tools/nodes/nodes.tool';
import { createAgentResumes } from '@sheavly/tools/sub-agent/sub-agent-resumes.helper';
import { readHistoryVia } from '@sheavly/tools/sub-agent/sub-agent-restore.helper';
import { rememberRestored } from '@sheavly/tools/sub-agent/sub-agent-restore-run.helper';
import { toolsFor } from '@sheavly/tools/sub-agent/sub-agent-toolset.tool';
import { createSubAgentTool } from '@sheavly/tools/sub-agent/sub-agent.tool';
import type { SubAgentOptions } from '@sheavly/tools/sub-agent/sub-agent.types';
import { restrictModels } from '@sheavly/tools/sub-agent/sub-agent.utils';
import { createOutputTools } from '@sheavly/tools/output/output.tool';
import { createTaskTools } from '@sheavly/tools/tasks/tasks.tool';
import type { AgentsExtensionOptions } from './agents.types.js';
import { createConsumerScope, createSubAgentScope, SUB_AGENTS } from './agents.utils.js';

// src/agents/ and dist/agents/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/** The models a sub-agent may run on, by name; empty allows every model. */
const ALLOWED_SUB_AGENTS = settingKey({
  manifest,
  name: 'agents.allowed-sub-agents',
  type: 'string-list',
});

/**
 * The extension for sub-agents and the background work around them: the task tools, `nodes` and
 * `inspect` (the nodes below the calling session), `control` (cancel, message, interrupt or close
 * a node by its id), `read_output` and `search_output` (when the host supplies `OUTPUT_READER`),
 * `start_agent`, and the history tools (when the host supplies `HISTORY`). Generic: nothing here
 * knows about files or commands.
 *
 * It reads the run's scoped services from the host in `activate` (session info, child sessions,
 * background tasks, task control, the model, the instructions, the output reader, the attachments
 * and the stored histories, the last three when the app has them), so the host
 * must supply them (`runServices`) and its `sheavly.json` must declare the grants it uses. It
 * holds no registry and does not import the loop: `child-sessions` runs a sub-agent's loop.
 *
 * It provides `SUB_AGENTS` per consumer. An extension that depends on it and declares the
 * `sub-agent:share` grant shares the tools and hooks sub-agents get with `share`: the sub-agent tool is built here with no tools of its own, so what
 * a sub-agent can do is decided by the extensions of the run, not by this one.
 */
export function createAgentsExtension(options: AgentsExtensionOptions = {}): Extension {
  return defineExtension({
    manifest,
    activate: ({ services, settings }) => {
      // The models sub-agents may run on: the app's, narrowed by the user's, the profile's or the
      // project's `agents.allowed-sub-agents` (empty: every model).
      const models = restrictModels({
        models: options.subAgentModels,
        allowed: settings.get(ALLOWED_SUB_AGENTS),
      });
      const sessions = services.get(SESSION_INFO);
      const children = services.get(CHILD_SESSIONS);
      const tasks = services.get(BACKGROUND_TASKS);
      const taskControl = services.get(TASK_CONTROL);
      const nodes = services.get(NODES);
      const provider = services.get(MODEL);
      const prompt = services.get(INSTRUCTIONS);
      const outputs = services.find(OUTPUT_READER);
      // Only a kept conversation has stored histories to search: without it the history tools are
      // not offered.
      const history = services.find(HISTORY);
      // Without it (an app that keeps no attachments) `start_agent` refuses a list of files.
      const attachments = services.find(ATTACHMENTS);
      // The raw scope stays in this closure: consumers get a scope that checks their grant first,
      // and the lists are read by `start_agent` alone.
      const { scope, shared } = createSubAgentScope();

      services.provideFor({
        key: SUB_AGENTS,
        create: (consumer) => createConsumerScope({ raw: scope, consumer }),
      });

      // The output tools go to sub-agents too, ahead of the tools other extensions share.
      const outputTools = outputs ? createOutputTools(outputs) : [];
      // The sub-agents of this run that can be continued once idle: `start_agent` adds each one,
      // and `control` (the main agent's and each sub-agent's) reads it.
      const resumes = createAgentResumes();

      scope.share({ tools: outputTools });

      // Shared by `start_agent` and the sub-agents a reopened conversation went on with: both read
      // the lists below when a run starts, so what an extension shares after this is built counts.
      const subAgentOptions: SubAgentOptions = {
        scopes: { sessions, children, tasks, taskControl, nodes },
        resumes,
        provider,
        attachments,
        // Read per sub-agent, not now: `coding` and the others contribute their sections
        // after this extension activates, and a sub-agent inherits them.
        get baseInstructions() {
          return prompt.text;
        },
        ...(options.subAgentProvider && { selectProvider: options.subAgentProvider }),
        ...(models && { models }),
        ...(options.summarizeWith && { summarizeWith: options.summarizeWith }),
        ...(options.keepAgentHistory && { keepHistory: options.keepAgentHistory }),
        // A copy per sub-agent, taken when it starts: a later revocation edits the shared
        // lists in place and must not reach a sub-agent that is already running.
        get tools() {
          return [...shared.tools];
        },
        // Read per sub-agent: an extension that activates later still adds its commands.
        get withTaskTools() {
          return shared.taskTools.length > 0;
        },
        get hooks() {
          return [...shared.hooks];
        },
      };

      // A reopened conversation's idle sub-agents are always taken, so no extension that activates
      // later can claim them just because the app kept no histories. Only with stored histories
      // can they be run again and messaged; without them they stay idle, unreachable by `control`,
      // and are closed only when the conversation ends.
      const restored = children.adoptRestored();

      if (history) {
        rememberRestored({
          options: subAgentOptions,
          restored,
          readHistory: readHistoryVia(history),
          // The extension, not the tools package, chooses the tools a sub-agent's run is built from.
          toolsOf: ({ own, nested, child }) =>
            toolsFor({ own, nested, child, startAgent: createSubAgentTool }),
        });
      }

      return {
        tools: [
          ...outputTools,
          ...createTaskTools({ tasks: taskControl, nodes }),
          ...createNodeTools({ nodes, history }),
          createSubAgentTool(subAgentOptions),
          createControlTool({ nodes, sessions, children, taskControl, resumes }),
          ...(history ? createHistoryTools({ history }) : []),
        ],
      };
    },
  });
}
