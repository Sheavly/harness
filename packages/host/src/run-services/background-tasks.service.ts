import { checkedNodeBody } from '@sheavly/extension/emit/emit.utils';
import type { BackgroundTaskScope } from '@sheavly/extension/run-services/run-services.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import type { TaskId } from '@sheavly/protocol/task/task.types';
import { NodeError } from '@sheavly/runtime/errors/nodes.errors';
import { TaskError } from '@sheavly/runtime/errors/tasks.errors';
import type { ExtensionFields } from '@sheavly/runtime/nodes/nodes.types';
import { isExtensionNodeKind } from '@sheavly/runtime/nodes/nodes.utils';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import type { TaskObserver } from '@sheavly/runtime/tasks/tasks.types';
import { missingTaskMessage } from '@sheavly/runtime/tasks/tasks.utils';
import type { WorkDefinition } from '@sheavly/runtime/tasks/work.types';
import { finiteWork, serviceWork, startWork } from '@sheavly/runtime/tasks/work.utils';
import { NodeFieldInvalidError, NodeKindNotContributedError } from '../errors/scopes.errors.js';
import { checkedLine, oversizedField } from './node-fields.utils.js';
import { requireOpenSession } from './open-session.helper.js';
import type { ScopeGuard } from './scope-guard.service.js';

/**
 * The work a caller passed, copied once: plain values, no `nodeKind` and no `nodeShape`, which only
 * the scope sets from what the host recorded.
 */
type WorkSnapshot = Omit<WorkDefinition, 'nodeKind' | 'nodeShape'>;

/**
 * `BackgroundTaskScope` for one extension. It remembers the ids of the tasks it started (a
 * private set) and every method sees only those: another extension's task reads as unknown, as
 * it does for a session that does not own it. `start` refuses work for a session that is not
 * open in the run, so no task is left under an owner nothing will ever cancel.
 */
export class BackgroundTasksScope implements BackgroundTaskScope {
  readonly #guard: ScopeGuard<'background-tasks'>;
  readonly #registry: TaskRegistry;
  readonly #sessions: Pick<SessionRegistry, 'get'>;
  /** The sub-agents this extension's child-sessions scope started: the sessions it may name. */
  readonly #children: ReadonlySet<SessionId>;
  readonly #owned = new Set<TaskId>();
  readonly #observers = new Set<TaskObserver>();
  /**
   * Events heard and not yet delivered, in the order heard. While a `start` of this scope runs
   * they wait for its id (the registry announces a task before it returns it), and are then
   * delivered or dropped by ownership: a task is owned only by the id its own `start` returned,
   * never by timing. They also wait while an observer is being called, so what an observer
   * causes (a nested `start`) is heard after the events already queued, never before.
   */
  readonly #queue: Parameters<TaskObserver>[0][] = [];
  #starting = 0;
  #draining = false;

  constructor(params: {
    guard: ScopeGuard<'background-tasks'>;
    registry: TaskRegistry;
    sessions: Pick<SessionRegistry, 'get'>;
    /** Without it the scope pairs no task with a session. */
    children?: ReadonlySet<SessionId>;
  }) {
    this.#guard = params.guard;
    this.#registry = params.registry;
    this.#sessions = params.sessions;
    this.#children = params.children ?? new Set();
    this.#guard.track(
      this.#registry.observe((event) => {
        this.#queue.push(event);
        this.#drain();
      }),
    );
    Object.freeze(this);
  }

  start: BackgroundTaskScope['start'] = (given) => {
    this.#guard.enter('start');

    // The caller's object is read here and never again: `nodeKind` once, every other field once by
    // the rest copy. A getter can answer differently each time, and what was checked must be what
    // starts, so everything below works with these two values. A `nodeShape` the caller passed is
    // dropped: the version and cursor of a kind are the host's record, not the extension's word.
    const { nodeKind, nodeShape: _shape, ...snapshot } = given;
    // Before anything starts: a kind the extension did not contribute opens no node and no task.
    const work =
      nodeKind === undefined
        ? this.#withOwnSession(snapshot)
        : this.#ownKindWork({ nodeKind, work: snapshot });

    requireOpenSession({
      sessions: this.#sessions,
      id: snapshot.sessionId,
      refused: 'work cannot start for it',
    });

    this.#starting++;

    try {
      const info = startWork({ tasks: this.#registry, work });

      this.#owned.add(info.id);

      return info;
    } finally {
      this.#starting--;
      this.#drain();
    }
  };

  get: BackgroundTaskScope['get'] = (id) => {
    this.#guard.enter('get');

    return this.#owned.has(id) ? this.#registry.get(id) : undefined;
  };

  report: BackgroundTaskScope['report'] = (id) => {
    this.#guard.enter('report');

    return this.#owned.has(id) ? this.#registry.report(id) : undefined;
  };

  list: BackgroundTaskScope['list'] = () => {
    this.#guard.enter('list');

    return this.#registry.list().filter((task) => this.#owned.has(task.id));
  };

  observe: BackgroundTaskScope['observe'] = (observer) => {
    this.#guard.enter('observe');

    this.#observers.add(observer);

    return this.#guard.track(() => {
      this.#observers.delete(observer);
    });
  };

  nodeOf: BackgroundTaskScope['nodeOf'] = (id) => {
    this.#guard.enter('nodeOf');

    return this.#owned.has(id) ? this.#registry.nodeIdOf(id) : undefined;
  };

  setNode: BackgroundTaskScope['setNode'] = (given) => {
    this.#guard.enter('setNode');

    // Each field of the caller's object is read once; the checks and the change use these copies.
    const { node, title, status, data, text } = given;
    const id = this.#ownedNode(node);
    const { extension } = this.#guard;
    const kind = this.#guard.contributedNodeKinds.find(
      (each) => each.name === this.#registry.nodes.get(id)?.kind,
    );

    // A kind the extension no longer contributes has no schema for `data` and no record to hold
    // `text` to: refuse them rather than drop them while the title is applied.
    if (!kind && (data !== undefined || text !== undefined)) {
      throw new NodeFieldInvalidError({
        extension,
        field: data === undefined ? 'text' : 'data',
        problem:
          'its node is of a kind this extension does not contribute, which holds no data or text',
      });
    }

    // Every field is checked, and fits the tree and the quotas, before any is set, so a refusal
    // leaves the node as it was.
    const fields: ExtensionFields = {
      ...(title !== undefined && {
        title: checkedLine({ extension, field: 'title', value: title }),
      }),
      ...(status !== undefined && {
        status: checkedLine({ extension, field: 'status', value: status }),
      }),
      ...(kind && checkedNodeBody({ extension, emitted: kind.name, recorded: kind, data, text })),
    };

    if (!this.#registry.nodes.extensionFieldsFit({ id, fields })) {
      throw new NodeFieldInvalidError({
        extension,
        field: oversizedField(fields),
        problem:
          'the title, status, data and text of a node together must fit in one entry of the tree channel, which is what a front end reads',
      });
    }

    this.#registry.nodes.setExtensionFields({ id, fields });
  };

  cancel: BackgroundTaskScope['cancel'] = async (id) => {
    this.#guard.enter('cancel');

    if (!this.#owned.has(id)) return undefined;

    return await this.#registry.cancel(id);
  };

  group: BackgroundTaskScope['group'] = (params) => {
    this.#guard.enter('group');

    for (const id of params.ids) {
      if (this.#owned.has(id)) continue;

      throw new TaskError({ reason: 'unknown_task', taskId: id, message: missingTaskMessage(id) });
    }

    this.#registry.group(params);
  };

  /**
   * `node` as a node id of a task this scope started. Anything else (a value that is no node id,
   * another extension's node, a node that does not exist) is refused with the same `NodeError`, so
   * the answer says nothing about which nodes exist, and the value is never printed.
   */
  #ownedNode(node: unknown): NodeId {
    const parsed = nodeIdSchema.safeParse(node);

    if (
      parsed.success &&
      [...this.#owned].some((id) => this.#registry.nodeIdOf(id) === parsed.data)
    ) {
      return parsed.data;
    }

    throw new NodeError({
      reason: 'unknown_node',
      message: 'No such node: this scope started no node of that id',
    });
  }

  /**
   * `work`, with the session it says it runs kept only when this extension's own child-sessions
   * scope started that session: the harness's sub-agent tool starts a child and its task through
   * one extension, so it pairs them. An extension that names a session it did not start (another's
   * child, the main session) would take its node, and have the loop release it with the task, so
   * its work is paired with no session.
   */
  #withOwnSession(work: WorkSnapshot): WorkDefinition {
    const { agentSessionId, ...rest } = work;

    return agentSessionId !== undefined && this.#children.has(agentSessionId) ? work : rest;
  }

  /**
   * `work` as a node of the kind it names, which must be one this extension contributed (a node
   * kind and a work kind of that name, recorded by the host at the check, never read from what the
   * extension holds). The node's kind comes from the record and its completion (finite or
   * service) from the recorded work kind, so what the caller passed as `backgroundKind` decides
   * nothing; the work takes no agent session and captures no output, which are the built-in
   * kinds' and the output scopes'. Throws `NodeKindNotContributedError` for any other name.
   */
  #ownKindWork(params: { nodeKind: string; work: WorkSnapshot }): WorkDefinition {
    const { nodeKind, work } = params;
    const { backgroundKind: _kind, agentSessionId: _agent, capture: _out, ...rest } = work;
    const recorded = this.#guard.contributedNodeKinds.find((kind) => kind.name === nodeKind);

    if (!recorded || !isExtensionNodeKind(recorded.name)) {
      throw new NodeKindNotContributedError({ extension: this.#guard.extension, nodeKind });
    }

    const build = recorded.completion === 'service' ? serviceWork : finiteWork;

    return {
      ...build(rest),
      nodeKind: recorded.name,
      nodeShape: { version: recorded.version, cursor: recorded.cursor },
    };
  }

  /** Delivers the queue in order, unless a `start` is running or an outer drain is already at it. */
  #drain(): void {
    if (this.#starting > 0 || this.#draining) return;

    this.#draining = true;

    try {
      for (let event = this.#queue.shift(); event; event = this.#queue.shift()) {
        this.#deliver(event);
      }
    } finally {
      this.#draining = false;
    }
  }

  /**
   * One event to every observer if its task is owned. An observer that throws never stops the
   * others, the queue or the `start` it runs under: its error is rethrown on its own, after this
   * call, so it still fails loudly as an uncaught error, as a registry listener's does.
   */
  #deliver(event: Parameters<TaskObserver>[0]): void {
    if (!this.#owned.has(event.update.task.id)) return;

    for (const observer of [...this.#observers]) {
      try {
        observer(event);
      } catch (caughtError) {
        queueMicrotask(() => {
          throw caughtError;
        });
      }
    }
  }
}
