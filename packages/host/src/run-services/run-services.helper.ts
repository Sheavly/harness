import type { RunAttachments } from '@sheavly/core/attachment/attachment.types';
import type { OutputStore } from '@sheavly/core/output/output.types';
import type { HostService } from '@sheavly/extension/extension/extension.types';
import { hostService } from '@sheavly/extension/extension/extension.utils';
import {
  APPROVALS,
  ATTACHMENTS,
  BACKGROUND_TASKS,
  CHILD_SESSIONS,
  HISTORY,
  INSTRUCTIONS,
  MAIN_SESSION,
  MODEL,
  NODES,
  OUTPUT_CAPTURE,
  OUTPUT_READER,
  SESSION_INFO,
  TASK_CONTROL,
} from '@sheavly/extension/run-services/run-services.utils';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { NodeReader } from '@sheavly/runtime/nodes/node-reader.service';
import type { Harness } from '../host/host.types.js';
import { ApprovalsScope } from './approvals.service.js';
import { AttachmentReaderScope } from './attachment-reader.service.js';
import { BackgroundTasksScope } from './background-tasks.service.js';
import { ChildSessionsScope } from './child-sessions.service.js';
import { ClosedAgents } from './closed-agents.service.js';
import { HistoryScope } from './history.service.js';
import { IdleAgents } from './idle-agents.service.js';
import { IdleLimits } from './idle-limits.service.js';
import { IdleSweeper } from './idle-sweeper.service.js';
import { ModelScope } from './model.service.js';
import { NodesScope } from './nodes.service.js';
import { OutputCaptureScope, OutputReaderScope } from './output-scopes.service.js';
import type { AttachmentAccess, HistoryAccess, RunLoop } from './run-services.types.js';
import { scopedService } from './scoped-service.helper.js';
import { SessionInfoScope } from './session-info.service.js';
import { TaskControlScope } from './task-control.service.js';

/**
 * The run services as `ExtensionHostOptions.services`, for every extension to read without a
 * dependency. Every one that can act on the run is built per extension and checks the grants its
 * manifest declares: `SESSION_INFO`, `CHILD_SESSIONS`, `BACKGROUND_TASKS`, `TASK_CONTROL`,
 * `NODES`, `HISTORY`, `OUTPUT_READER`, `OUTPUT_CAPTURE`, `ATTACHMENTS`, `MODEL` and `APPROVALS`. The
 * output pair reads as not provided (`find` answers `undefined`) when the app has no output store,
 * `ATTACHMENTS` when it gives no `attachmentAccess` and `HISTORY` when it gives no `historyAccess`,
 * though their grants stay known. `INSTRUCTIONS` (a read-only view that composes the prompt at each read) and
 * `MAIN_SESSION` need no grant. `runSession` is the
 * loop's runner, which `CHILD_SESSIONS` calls itself so no extension holds the loop or a registry.
 * Grants limit what a service does for an extension; they are not a sandbox, and an app filters
 * this list for extensions it trusts less.
 */
export function runServices(params: {
  harness: Harness;
  outputs?: OutputStore | undefined;
  runSession: RunLoop;
  /**
   * The run's attachment types and store, which every child run is given too: a sub-agent shares
   * its parent's store, so a reference one holds is valid in the other. No extension holds it.
   */
  attachments?: RunAttachments | undefined;
  /**
   * The conversation's store and the run's types for the `attachments` service, which reads the
   * text of its files for an extension. Separate from `attachments` because an app builds these
   * services before its extensions have contributed the types.
   */
  attachmentAccess?: AttachmentAccess | undefined;
  /**
   * The conversation's stored histories, for the `history` service. An app that keeps no
   * conversations gives none, and the service reads as not provided, like the output pair.
   */
  historyAccess?: HistoryAccess | undefined;
  /**
   * The most idle sub-agents each agent keeps of those it started: past it the least recently
   * active is closed. A whole number; 0 or none means no cap. The host's own limits at the
   * child and node caps need no setting and are always on.
   */
  maxIdleSubAgents?: number | undefined;
  /**
   * How long, in milliseconds, a sub-agent may stay idle: one past it is closed, least recently
   * active first, silently. A positive whole number; 0 or none means no time limit. A reopened
   * conversation closes the restored agents already past it when this is called.
   */
  idleSubAgentTimeoutMs?: number | undefined;
  /**
   * The run's lifetime: when it aborts the timer behind `idleSubAgentTimeoutMs` is cleared and
   * never runs again. Without one the timer lives until the process ends (it never keeps it alive).
   */
  signal?: AbortSignal | undefined;
  /**
   * Told each error of a sweep for `idleSubAgentTimeoutMs`, a courtesy that must never end the
   * server or stop a conversation from opening, so every one is dropped after it. Must not throw.
   * None: dropped unheard.
   */
  onIdleSweepError?: ((error: unknown) => void) | undefined;
}): HostService[] {
  const { harness, outputs, runSession, attachments, attachmentAccess, historyAccess } = params;
  const { sessions, tasks, mainSession, approvals } = harness;
  // The reasons the host closed sub-agents for, which `NODES` tells the owner and its ancestors.
  // Memory only, so a reopened conversation starts with none.
  const closedAgents = new ClosedAgents();
  const reader = new NodeReader({
    nodes: harness.nodes,
    sessions,
    tasks,
    closed: (id) => closedAgents.lookup(id),
  });
  // The sub-agents each extension's child-sessions scope started, which its own background-tasks
  // scope may pair a task with (`StartTask.agentSessionId`): the harness's sub-agent tool starts a
  // child and its task through the one extension, and no extension can name another's child.
  const startedChildren = new Map<string, Set<SessionId>>();
  // One per run, shared by every extension's child-sessions scope: it holds the sub-agents'
  // idle-since clock and the children with a run in flight. Internal to the host.
  const idle = new IdleAgents({ registry: sessions });
  // After `idle`, whose clock it reads: closes the least recently active idle sub-agents, an
  // extension's only among the ones that extension started.
  const limits = new IdleLimits({
    registry: sessions,
    tasks,
    approvals,
    agents: idle,
    closed: closedAgents,
    maxIdlePerOwner: params.maxIdleSubAgents,
    peersOf: (id) => [...startedChildren.values()].find((started) => started.has(id)),
  });

  // After the registries (a reopen's channels are attached): its first sweep closes the restored
  // agents already past the time. It holds nothing the caller must keep: the run's `signal` stops it.
  IdleSweeper.start({
    limits,
    timeoutMs: params.idleSubAgentTimeoutMs,
    signal: params.signal,
    onSweepError: params.onIdleSweepError,
  });

  const startedBy = (extension: string): Set<SessionId> => {
    const known = startedChildren.get(extension) ?? new Set<SessionId>();

    startedChildren.set(extension, known);

    return known;
  };

  return [
    scopedService({
      key: SESSION_INFO,
      service: 'session-info',
      build: (guard) => new SessionInfoScope({ guard, sessions }),
    }),
    scopedService({
      key: CHILD_SESSIONS,
      service: 'child-sessions',
      build: (guard) =>
        new ChildSessionsScope({
          guard,
          registry: sessions,
          tasks,
          main: mainSession,
          runLoop: runSession,
          attachments,
          channels: harness.nodeChannels,
          started: startedBy(guard.extension),
          idle,
          limits,
        }),
    }),
    scopedService({
      key: BACKGROUND_TASKS,
      service: 'background-tasks',
      build: (guard) =>
        new BackgroundTasksScope({
          guard,
          registry: tasks,
          sessions,
          children: startedBy(guard.extension),
        }),
    }),
    scopedService({
      key: TASK_CONTROL,
      service: 'task-control',
      build: (guard) => new TaskControlScope({ guard, tasks }),
    }),
    scopedService({
      key: NODES,
      service: 'nodes',
      build: (guard) => new NodesScope({ guard, reader }),
    }),
    // Without a store (an app that keeps no conversations) it reads as not provided, like outputs.
    scopedService({
      key: HISTORY,
      service: 'history',
      build: (guard) =>
        historyAccess && new HistoryScope({ guard, sessions, access: historyAccess }),
    }),
    scopedService({
      key: MODEL,
      service: 'model',
      build: (guard) => new ModelScope({ guard, provider: harness.provider }),
    }),
    scopedService({
      key: APPROVALS,
      service: 'approvals',
      build: (guard) => new ApprovalsScope({ guard, registry: approvals, sessions }),
    }),
    // Without a store these read as not provided (`find` answers undefined), but stay supplied so
    // a manifest that asks for their grants still activates.
    scopedService({
      key: OUTPUT_READER,
      service: 'output-reader',
      build: (guard) => outputs && new OutputReaderScope({ guard, store: outputs }),
    }),
    scopedService({
      key: OUTPUT_CAPTURE,
      service: 'output-capture',
      build: (guard) => outputs && new OutputCaptureScope({ guard, store: outputs }),
    }),
    // Without an access (an app that keeps no attachments) it reads as not provided, like outputs.
    scopedService({
      key: ATTACHMENTS,
      service: 'attachments',
      build: (guard) =>
        attachmentAccess && new AttachmentReaderScope({ guard, access: attachmentAccess }),
    }),
    // A read-only view: the harness keeps the object that takes contributions.
    hostService({
      key: INSTRUCTIONS,
      value: Object.freeze({
        get text() {
          return harness.systemPrompt.text;
        },
      }),
    }),
    // A frozen copy: the harness keeps its own object, which no extension can reach to change.
    hostService({ key: MAIN_SESSION, value: Object.freeze({ ...mainSession }) }),
  ];
}
