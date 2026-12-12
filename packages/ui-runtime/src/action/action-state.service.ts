import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { callListeners, listenersOf, register } from '../runtime/runtime-listeners.utils.js';
import { viewId } from '../runtime/runtime-placement.utils.js';
import { slotKey } from '../runtime/runtime-slot-key.utils.js';
import type { ListenerRegistry, ViewRef } from '../runtime/runtime.types.js';
import { IDLE_ACTION_STATE } from './action.constants.js';
import type { ActionState } from './action.types.js';
import { errorState } from './action-state.utils.js';
import type { ActionSlot, DispatcherParams, StoredAction } from './dispatch.types.js';

function keyOf(slot: ActionSlot): string {
  return slotKey(slot);
}

/**
 * What each component's action is doing, per view and component id, and who is listening. A state
 * belongs to a component of one kind: it is dropped when the id goes or comes back as another kind
 * (`dropWhere`), so a button's `pending` is never shown on the form that took its id. Only a state
 * that is not idle is kept, so what is held is bounded by the components of the held views. A
 * listener that throws is handed to `onThrow` and the rest are still called.
 */
export class ActionStateStore {
  readonly #byView = new Map<string, Map<ComponentId, StoredAction>>();
  readonly #listeners: ListenerRegistry<string> = new Map();
  readonly #onThrow: DispatcherParams['onThrow'];
  #closed = false;

  constructor(onThrow: DispatcherParams['onThrow']) {
    this.#onThrow = onThrow;
  }

  /** The state of the component, `idle` while it holds none; the same object until it changes. */
  read(slot: ActionSlot): ActionState {
    return this.#byView.get(viewId(slot.view))?.get(slot.id)?.state ?? IDLE_ACTION_STATE;
  }

  isPending(slot: ActionSlot): boolean {
    return this.read(slot).status === 'pending';
  }

  /** Whether this very state object is the one the component holds: only its own request may clear it. */
  holds(params: ActionSlot & { state: ActionState }): boolean {
    return this.#byView.get(viewId(params.view))?.get(params.id)?.state === params.state;
  }

  /**
   * Makes `state` the component's, and tells whoever listens unless `quiet` (the caller then tells
   * with `announce` once it has finished what must come first); `idle` forgets it. Nothing is
   * written once the store is closed, so no state can reappear after `close`.
   */
  write(params: ActionSlot & { state: ActionState; kind: string; quiet?: boolean }): void {
    const { view, id, state, kind, quiet = false } = params;
    const vid = viewId(view);

    if (this.#closed) return;

    const held = this.#byView.get(vid) ?? new Map<ComponentId, StoredAction>();

    if (state === IDLE_ACTION_STATE) held.delete(id);
    else held.set(id, { state, kind });

    if (held.size === 0) this.#byView.delete(vid);
    else this.#byView.set(vid, held);

    if (!quiet) this.#tell([{ view, id }]);
  }

  /** Tells whoever listens to the component that its state is what `read` says now. */
  announce(slot: ActionSlot): void {
    this.#tell([slot]);
  }

  /** Stops showing what was said about a field once the user edited it. */
  clearFieldError(params: ActionSlot & { field: string }): void {
    const { view, id, field } = params;
    const held = this.#byView.get(viewId(view))?.get(id);

    if (held?.state.status !== 'error' || !Object.hasOwn(held.state.fieldErrors, field)) return;

    const fieldErrors = Object.fromEntries(
      Object.entries(held.state.fieldErrors).filter(([name]) => name !== field),
    );
    const { error } = held.state;
    const next =
      Object.keys(fieldErrors).length === 0 && error === undefined
        ? IDLE_ACTION_STATE
        : errorState({ ...(error !== undefined && { error }), fieldErrors });

    this.write({ view, id, state: next, kind: held.kind });
  }

  /** Drops the states of a view that `keep` does not keep (by id and kind), and tells whoever listens. */
  dropWhere(params: { view: ViewRef; keep: (id: ComponentId, kind: string) => boolean }): void {
    const { view, keep } = params;
    const vid = viewId(view);
    const held = this.#byView.get(vid);
    const gone = [...(held?.entries() ?? [])].filter(([id, { kind }]) => !keep(id, kind));

    for (const [id] of gone) held?.delete(id);

    if (held?.size === 0) this.#byView.delete(vid);

    this.#tell(gone.map(([id]) => ({ view, id })));
  }

  subscribe(params: ActionSlot & { listener: () => void }): () => void {
    const { listener } = params;
    const registry = this.#listeners;

    // A closed store holds no listener: the unsubscribe it gives has nothing to remove.
    return this.#closed ? () => undefined : register({ registry, key: keyOf(params), listener });
  }

  /** Drops every state and every listener. */
  close(): void {
    this.#closed = true;
    this.#byView.clear();
    this.#listeners.clear();
  }

  #tell(slots: readonly ActionSlot[]): void {
    callListeners({
      pending: listenersOf({ registry: this.#listeners, keys: slots.map(keyOf) }),
      isClosed: () => this.#closed,
      onThrow: (thrown) => {
        this.#onThrow({ kind: 'listenerErrors', thrown });
      },
    });
  }
}
