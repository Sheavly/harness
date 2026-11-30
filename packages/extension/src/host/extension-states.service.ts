import { ExtensionStateError } from '../errors/extension.errors.js';
import type { StartableNodeKind } from '../extension/extension.types.js';
import type { ExtensionLife, ExtensionState } from './extension-state.types.js';
import { canMove } from './extension-state.utils.js';

/**
 * The one state of each extension in a host, moved only along `EXTENSION_TRANSITIONS`. What an
 * extension has contributed so far is read from here, never from a separate record: its tool
 * names count only while it is `merged`.
 */
export class ExtensionStates {
  readonly #lives = new Map<string, ExtensionLife>();

  constructor(extensions: Iterable<string>) {
    for (const extension of extensions) this.#lives.set(extension, { state: 'sealed' });
  }

  /** The state of an extension the host was built with. */
  stateOf(extension: string): ExtensionState {
    return this.#life(extension).state;
  }

  /**
   * Moves to `verified`, recording the tool names and the startable node kinds the manifest check
   * passed. Throws when the table refuses it.
   */
  verify(params: {
    extension: string;
    tools: readonly string[];
    nodeKinds: readonly StartableNodeKind[];
  }): void {
    const { extension, tools, nodeKinds } = params;

    this.#assertMove({ extension, to: 'verified' });
    this.#lives.set(extension, { state: 'verified', tools, nodeKinds });
  }

  /** Moves to `to`; `merged` keeps the names recorded at `verified`. Throws when the table refuses it. */
  move(params: { extension: string; to: Exclude<ExtensionState, 'verified'> }): void {
    const { extension, to } = params;
    const from = this.#life(extension);

    this.#assertMove({ extension, to });

    if (to === 'merged') {
      this.#lives.set(extension, {
        state: 'merged',
        tools: 'tools' in from ? from.tools : [],
        nodeKinds: 'nodeKinds' in from ? from.nodeKinds : [],
      });

      return;
    }

    this.#lives.set(extension, { state: to });
  }

  /** The tool names the extension contributed, once the merge passed; empty in every other state. */
  contributedTools(extension: string): readonly string[] {
    const life = this.#lives.get(extension);

    return life?.state === 'merged' ? life.tools : [];
  }

  /** The node kinds the extension may start work of, once the merge passed; empty in every other state. */
  contributedNodeKinds(extension: string): readonly StartableNodeKind[] {
    const life = this.#lives.get(extension);

    return life?.state === 'merged' ? life.nodeKinds : [];
  }

  #life(extension: string): ExtensionLife {
    const life = this.#lives.get(extension);

    if (!life) throw new ExtensionStateError({ extension, from: 'unknown', to: 'unknown' });

    return life;
  }

  #assertMove(params: { extension: string; to: ExtensionState }): void {
    const { extension, to } = params;
    const from = this.stateOf(extension);

    if (!canMove({ from, to })) throw new ExtensionStateError({ extension, from, to });
  }
}
