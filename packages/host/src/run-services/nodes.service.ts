import type { NodeInspection } from '@sheavly/extension/run-services/run-services.types';
import type { ScopeGuard } from './scope-guard.service.js';

/**
 * `NodeInspection` for one extension: every method needs `node:read`. It reads through a
 * `NodeReader`, which answers for the session each call names and for nothing else: its own node
 * and what is under it. The scope holds no registry of its own and writes nothing.
 */
export class NodesScope implements NodeInspection {
  readonly #guard: ScopeGuard<'nodes'>;
  readonly #reader: NodeInspection;

  constructor(params: { guard: ScopeGuard<'nodes'>; reader: NodeInspection }) {
    this.#guard = params.guard;
    this.#reader = params.reader;
    Object.freeze(this);
  }

  list: NodeInspection['list'] = (params) => {
    this.#guard.enter('list');

    return this.#reader.list(params);
  };

  subtree: NodeInspection['subtree'] = (sessionId) => {
    this.#guard.enter('subtree');

    return this.#reader.subtree(sessionId);
  };

  get: NodeInspection['get'] = (params) => {
    this.#guard.enter('get');

    return this.#reader.get(params);
  };

  closedReason: NodeInspection['closedReason'] = (params) => {
    this.#guard.enter('closedReason');

    return this.#reader.closedReason(params);
  };
}
