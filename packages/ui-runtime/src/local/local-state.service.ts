import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { callListeners, listenersOf, register } from '../runtime/runtime-listeners.utils.js';
import { viewId } from '../runtime/runtime-placement.utils.js';
import { slotKey } from '../runtime/runtime-slot-key.utils.js';
import type { ListenerRegistry, ViewRef } from '../runtime/runtime.types.js';
import { NO_LOCAL_STATE } from './local.constants.js';
import type {
  LocalCacheEntry,
  LocalRef,
  LocalResult,
  LocalSlot,
  LocalSnapshot,
  LocalState,
  LocalStateParams,
  LocalWrite,
} from './local.types.js';
import { reconcileSlot } from './local-reconcile.utils.js';
import { sameSnapshot, snapshotOf } from './local-snapshot.utils.js';
import { writeSlot } from './local-write.utils.js';

function keyOf(ref: LocalRef): string {
  return slotKey(ref);
}

/**
 * What the user changed in the components of the held views, per (view, component id): form values
 * (dirty tracking: an edited field keeps what was typed whatever its default becomes), a choice's
 * picks, a collapsible section's state and a table's local sort. Only what differs from the view
 * is kept, so a component nobody touched holds nothing, and what is kept is bounded by the
 * components of the held views. `reconcile` is told by the runtime what changed in the views and
 * drops what no longer fits. Nothing here is ever sent: a form's values go out only when it is
 * submitted. A write never throws, and a listener that throws is handed to `onThrow` and the rest
 * are still called.
 */
export class LocalStateService implements LocalState {
  readonly #indexOf: LocalStateParams['indexOf'];
  readonly #onThrow: LocalStateParams['onThrow'];
  readonly #isLocked: LocalStateParams['isLocked'];
  readonly #onFill: LocalStateParams['onFill'];
  readonly #slots = new Map<string, Map<ComponentId, LocalSlot>>();
  readonly #seen = new Map<string, Map<ComponentId, LocalCacheEntry>>();
  readonly #listeners: ListenerRegistry<string> = new Map();
  #closed = false;

  constructor(params: LocalStateParams) {
    this.#indexOf = params.indexOf;
    this.#onThrow = params.onThrow;
    this.#isLocked = params.isLocked;
    this.#onFill = params.onFill;
  }

  read(ref: LocalRef): LocalSnapshot {
    const vid = viewId(ref.view);
    const target = this.#indexOf(ref.view)?.targets.get(ref.id);
    const slot = this.#slots.get(vid)?.get(ref.id);
    const cached = this.#seen.get(vid)?.get(ref.id);

    if (cached && cached.slot === slot && cached.component === target?.component) {
      return cached.snapshot;
    }

    const next = snapshotOf({ target, slot });

    if (next.kind === 'none') {
      this.#forget(ref);

      return NO_LOCAL_STATE;
    }

    const snapshot =
      cached && sameSnapshot({ a: cached.snapshot, b: next }) ? cached.snapshot : next;
    const seen = this.#seen.get(vid) ?? new Map<ComponentId, LocalCacheEntry>();

    seen.set(ref.id, { ref, snapshot, slot, component: target?.component });
    this.#seen.set(vid, seen);

    return snapshot;
  }

  fill(params: LocalRef & { field: string; value: unknown }): LocalResult {
    const result = this.#write({
      ref: params,
      write: { kind: 'fill', field: params.field, value: params.value },
    });

    if (result.ok) this.#onFill({ view: params.view, id: params.id, field: params.field });

    return result;
  }

  select(params: LocalRef & { values: readonly string[] }): LocalResult {
    return this.#write({ ref: params, write: { kind: 'select', values: params.values } });
  }

  setOpen(params: LocalRef & { open: boolean }): LocalResult {
    return this.#write({ ref: params, write: { kind: 'setOpen', open: params.open } });
  }

  sortBy(params: LocalRef & { by: string }): LocalResult {
    return this.#write({ ref: params, write: { kind: 'sortBy', by: params.by } });
  }

  reset(ref: LocalRef): LocalResult {
    const target = this.#indexOf(ref.view)?.targets.get(ref.id);

    if (target === undefined) return { ok: false, reason: 'unknown_component' };

    if (this.#isLocked(ref)) return { ok: false, reason: 'pending' };

    if (snapshotOf({ target, slot: undefined }).kind === 'none') {
      return { ok: false, reason: 'not_local' };
    }

    this.#setSlot({ ref, slot: undefined });
    this.#tell([this.#settle(ref)]);

    return { ok: true };
  }

  subscribe(params: LocalRef & { listener: () => void }): () => void {
    if (this.#closed) return () => undefined;

    return register({ registry: this.#listeners, key: keyOf(params), listener: params.listener });
  }

  /**
   * Makes the state fit the views after the runtime changed them: a removed view loses all of it,
   * and a view that was put or patched keeps what still fits (the component is there with the
   * same kind, the field and the option too). Whoever reads a component that now reads differently
   * is told, once.
   */
  reconcile(params: { touched: readonly ViewRef[]; removed: readonly ViewRef[] }): void {
    const { touched, removed } = params;

    for (const view of removed) this.#slots.delete(viewId(view));

    for (const view of touched) this.#fitSlots(view);

    const refs = [...removed, ...touched].flatMap((view) => [
      ...(this.#seen.get(viewId(view))?.values() ?? []),
    ]);

    this.#tell(refs.map((entry) => this.#settle(entry.ref)));
  }

  /** Drops every listener and everything held. */
  close(): void {
    this.#closed = true;
    this.#slots.clear();
    this.#seen.clear();
    this.#listeners.clear();
  }

  #write(params: { ref: LocalRef; write: LocalWrite }): LocalResult {
    const { ref, write } = params;

    if (this.#isLocked(ref)) return { ok: false, reason: 'pending' };

    const target = this.#indexOf(ref.view)?.targets.get(ref.id);
    const written = writeSlot({
      target,
      slot: this.#slots.get(viewId(ref.view))?.get(ref.id),
      write,
    });

    if (!written.ok) return written;

    this.#setSlot({ ref, slot: written.slot });
    this.#tell([this.#settle(ref)]);

    return { ok: true };
  }

  #setSlot(params: { ref: LocalRef; slot: LocalSlot | undefined }): void {
    const { ref, slot } = params;
    const vid = viewId(ref.view);
    const slots = this.#slots.get(vid) ?? new Map<ComponentId, LocalSlot>();

    if (slot === undefined) slots.delete(ref.id);
    else slots.set(ref.id, slot);

    if (slots.size === 0) this.#slots.delete(vid);
    else this.#slots.set(vid, slots);
  }

  #fitSlots(view: ViewRef): void {
    const slots = this.#slots.get(viewId(view));

    if (slots === undefined) return;

    const index = this.#indexOf(view);

    for (const [id, slot] of [...slots]) {
      const fitting = reconcileSlot({ slot, target: index?.targets.get(id) });

      this.#setSlot({ ref: { view, id }, slot: fitting });
    }
  }

  #forget(ref: LocalRef): void {
    const vid = viewId(ref.view);
    const seen = this.#seen.get(vid);

    seen?.delete(ref.id);

    if (seen?.size === 0) this.#seen.delete(vid);
  }

  /** Reads the component again and says whether what it reads changed from what it last read. */
  #settle(ref: LocalRef): string | undefined {
    const before = this.#seen.get(viewId(ref.view))?.get(ref.id)?.snapshot;

    return this.read(ref) === (before ?? NO_LOCAL_STATE) ? undefined : keyOf(ref);
  }

  #tell(changed: readonly (string | undefined)[]): void {
    const keys = changed.filter((key): key is string => key !== undefined);

    callListeners({
      pending: listenersOf({ registry: this.#listeners, keys }),
      isClosed: () => this.#closed,
      onThrow: this.#onThrow,
    });
  }
}
