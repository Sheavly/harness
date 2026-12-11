import { z } from 'zod';
import { SUB_AGENTS } from '@sheavly/agents/agents/agents.utils';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { ExtensionEmit } from '@sheavly/extension/emit/emit.types';
import type { ExtensionOrigin } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import {
  APPROVALS,
  BACKGROUND_TASKS,
  CHILD_SESSIONS,
  MAIN_SESSION,
  MODEL,
  NODE_CONTROL,
  OUTPUT_CAPTURE,
  OUTPUT_READER,
  SESSION_INFO,
} from '@sheavly/extension/run-services/run-services.utils';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { finiteWork } from '@sheavly/runtime/tasks/work.utils';
import { manifestOf } from './manifest.fake.js';
import { ALL_GRANTS, SHARE_GRANT } from './testing.constants.js';
import type { ProbeScopes } from './testing.types.js';

const progress = z.object({ done: z.number() });

/** Test-only: what a probe that shares with sub-agents holds: every v1 grant and `sub-agent:share`. */
export const GRANTS_WITH_SHARE = [...ALL_GRANTS, SHARE_GRANT];

/**
 * Test-only: an extension that reads every scoped run service, holds them for the test, and
 * declares exactly the `grants` given. What a probe is does not depend on `origin`: a built-in
 * and a third-party probe declare the same manifest, so a test runs the same assertions for both.
 * With `emits` it declares and contributes one event and one notice, named after the probe. With
 * `tools` it declares and contributes a trivial tool of each name; with `declaredTools` it only
 * declares those names in its manifest and contributes nothing under them. With `subAgents` it
 * depends on `agents`, requires `sub-agents` and holds that scope as `sharing`; the grant to use
 * it (`sub-agent:share`) is only held if `grants` lists it. `onActivate` runs inside `activate`
 * once the scopes are held, so a test can act while the run is still activating.
 */
export function scopeProbe(params: {
  name: string;
  origin?: ExtensionOrigin | undefined;
  grants?: string[];
  emits?: boolean | undefined;
  tools?: string[];
  declaredTools?: string[];
  subAgents?: boolean;
  onActivate?: () => void;
}) {
  const { name, origin, grants = ALL_GRANTS, emits = false, tools = [] } = params;
  const { declaredTools = [], subAgents = false, onActivate } = params;
  const kind = `${name}.wait`;
  const eventKind = `${name}.progress`;
  const topic = `${name}.reminder`;
  let held: { scopes: ProbeScopes; emit: ExtensionEmit } | undefined;
  const extension = defineExtension({
    origin,
    manifest: manifestOf({
      name,
      grants,
      tools: [...tools, ...declaredTools],
      workKinds: [kind],
      emits: emits ? { events: [eventKind], modelFacingNotices: true } : {},
      dependsOn: subAgents ? ['agents'] : [],
      services: {
        requires: [
          ...(subAgents ? [SUB_AGENTS.name] : []),
          SESSION_INFO.name,
          CHILD_SESSIONS.name,
          BACKGROUND_TASKS.name,
          NODE_CONTROL.name,
          APPROVALS.name,
          MODEL.name,
          MAIN_SESSION.name,
        ],
        optional: [OUTPUT_READER.name, OUTPUT_CAPTURE.name],
      },
    }),
    activate: ({ services, emit }) => {
      held = {
        emit,
        scopes: {
          info: services.get(SESSION_INFO),
          child: services.get(CHILD_SESSIONS),
          tasks: services.get(BACKGROUND_TASKS),
          control: services.get(NODE_CONTROL),
          approvals: services.get(APPROVALS),
          model: services.get(MODEL),
          main: services.get(MAIN_SESSION),
          reader: services.find(OUTPUT_READER),
          capture: services.find(OUTPUT_CAPTURE),
          sharing: subAgents ? services.get(SUB_AGENTS) : undefined,
        },
      };
      onActivate?.();

      return {
        tools: tools.map((toolName) =>
          defineTool({
            name: toolName,
            description: `Probe tool ${toolName}`,
            inputSchema: z.object({}),
            execute: async () => 'ok',
          }),
        ),
        workKinds: [{ name: kind, description: 'Waits to be cancelled', completion: 'finite' }],
        ...(emits && {
          events: [{ kind: eventKind, version: 1, schema: progress }],
          notices: [{ topic, version: 1, schema: progress }],
        }),
      };
    },
  });

  const probe = () => {
    if (!held) throw new Error(`${name} has not activated`);

    return held;
  };

  return {
    extension,
    eventKind,
    topic,
    scopes: () => probe().scopes,
    emit: () => probe().emit,
    /** Starts work for `sessionId` through this probe's own `BackgroundTaskScope`, until cancelled. */
    startWaiting: (sessionId: SessionId) =>
      probe().scopes.tasks.start(
        finiteWork({
          command: kind,
          description: 'waits',
          sessionId,
          run: ({ signal }) =>
            new Promise((resolve) =>
              signal.addEventListener('abort', () => resolve({ exitCode: 1 })),
            ),
        }),
      ),
  };
}
