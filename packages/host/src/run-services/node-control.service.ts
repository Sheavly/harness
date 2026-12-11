import type { NodeControl } from '@sheavly/extension/run-services/run-services.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { NodeWorkControl } from '@sheavly/runtime/nodes/node-work-control.service';
import type { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { ScopeArgumentError } from '../errors/scopes.errors.js';
import type { ScopeGuard } from './scope-guard.service.js';

/** The registry members a `NodeControlScope` uses: no `start`, `cancelAll`, `cancelSession` or deliveries. */
type TaskSource = Pick<TaskRegistry, 'getOwned' | 'taskIdOf' | 'cancel' | 'group' | 'release'>;

/**
 * `NodeControl` for one extension: what an agent does to the work of the nodes it started, by node
 * id, whatever extension started the work. It owns nothing and exposes no registry: every call
 * checks `node:control` and then goes to `NodeWorkControl`, which resolves the node to its work and
 * answers for the calling session alone.
 */
export class NodeControlScope implements NodeControl {
  readonly #guard: ScopeGuard<'node-control'>;
  readonly #work: NodeControl;

  constructor(params: { guard: ScopeGuard<'node-control'>; tasks: TaskSource }) {
    this.#guard = params.guard;
    this.#work = new NodeWorkControl({ tasks: params.tasks });
    Object.freeze(this);
  }

  cancel: NodeControl['cancel'] = async (params) => {
    this.#guard.enter('cancel');

    return await this.#work.cancel({ ...params, sessionId: this.#required(params.sessionId) });
  };

  interrupt: NodeControl['interrupt'] = async (params) => {
    this.#guard.enter('interrupt');

    return await this.#work.interrupt({ ...params, sessionId: this.#required(params.sessionId) });
  };

  group: NodeControl['group'] = (params) => {
    this.#guard.enter('group');
    this.#work.group({ ...params, sessionId: this.#required(params.sessionId) });
  };

  // The registry reads an absent session as every task of the run, so a call without one is refused.
  #required(sessionId: SessionId | undefined): SessionId {
    if (sessionId !== undefined) return sessionId;

    throw new ScopeArgumentError('A node control call needs the sessionId it is about');
  }
}
