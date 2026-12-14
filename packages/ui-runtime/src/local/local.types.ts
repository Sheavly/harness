import type {
  ComponentId,
  ViewComponent,
  ViewComponentOf,
  ViewField,
} from '@sheavly/protocol/view/view.types';
import type { ViewRef } from '../runtime/runtime.types.js';
import type { ViewIndex } from '../action/view-index.types.js';

/** A component of a held view, by the view and the component's id. */
export type LocalRef = { view: ViewRef; id: ComponentId };

/** How a table is sorted: a column's key and a direction. */
export type LocalSort = NonNullable<ViewComponentOf<'table'>['sort']>;

/**
 * What the runtime holds for one component, as a UI reads it. `form`: the values shown (each
 * field's default, a toggle off and a multiselect with nothing picked when it has none, over what
 * the user typed) and the names of the fields the user edited. `choice`: what was picked, or
 * `undefined` while nothing was. `section`: whether a collapsible section is open. `table`: how it
 * is sorted. `none`: the component holds no local state (it is not there, or it is of a kind
 * that has none). The object is the same one until something it says changes, so it is a store
 * snapshot.
 */
export type LocalSnapshot =
  | { kind: 'none' }
  | {
      kind: 'form';
      values: Readonly<Record<string, unknown>>;
      dirty: readonly string[];
    }
  | { kind: 'choice'; selected: readonly string[] | undefined }
  | { kind: 'section'; open: boolean }
  | { kind: 'table'; sort: LocalSort | undefined };

/**
 * Why a write to local state was refused: nothing changed. `pending`: the component's action is in
 * flight, and a component that is sending is not edited.
 */
export type LocalRefusal =
  'unknown_component' | 'wrong_kind' | 'unknown_field' | 'invalid_value' | 'not_local' | 'pending';

/** One change a user makes to a component. */
export type LocalWrite =
  | { kind: 'fill'; field: string; value: unknown }
  | { kind: 'select'; values: unknown }
  | { kind: 'setOpen'; open: boolean }
  | { kind: 'sortBy'; by: string };

/** What a write comes to: the slot the component holds from now on, or why it is refused. */
export type WrittenSlot = { ok: true; slot: LocalSlot } | { ok: false; reason: LocalRefusal };

/** What a write to local state answers; it never throws. */
export type LocalResult = { ok: true } | { ok: false; reason: LocalRefusal };

/** One value the user gave a field, with the kind of field it was given to. */
export type DirtyValue = { kind: ViewField['kind']; value: unknown };

/**
 * What the runtime keeps for one component the user changed: only what differs from what the
 * view says, so a component nobody touched holds nothing.
 */
export type LocalSlot =
  | { kind: 'form'; dirty: ReadonlyMap<string, DirtyValue> }
  | { kind: 'choice'; selected: readonly string[] }
  | { kind: 'section'; open: boolean }
  | { kind: 'table'; sort: LocalSort };

/**
 * What a read left behind for one component: the snapshot it answered, and what it was made from,
 * so a read with the same slot and the same drawn component answers the same object without work.
 */
export type LocalCacheEntry = {
  ref: LocalRef;
  snapshot: LocalSnapshot;
  slot: LocalSlot | undefined;
  component: ViewComponent | undefined;
};

/** The local state of one runtime, which a UI reads and writes through the runtime. */
export type LocalState = {
  /** The state now; `none` while the component holds none. The same object until it changes. */
  read(ref: LocalRef): LocalSnapshot;
  /** Sets what the user typed into a field of a form; it stays until reset, whatever the form's default becomes. */
  fill(params: LocalRef & { field: string; value: unknown }): LocalResult;
  /** Sets what the user picked in a choice: option values, as many as the choice has options. */
  select(params: LocalRef & { values: readonly string[] }): LocalResult;
  /** Opens or closes a collapsible section. */
  setOpen(params: LocalRef & { open: boolean }): LocalResult;
  /** Sorts a table that sorts here by a sortable column: again by the same one reverses it. */
  sortBy(params: LocalRef & { by: string }): LocalResult;
  /** Forgets what the user changed in a component and shows what the view says again. */
  reset(ref: LocalRef): LocalResult;
  /** Calls `listener` when what `read` answers for the component changes; returns the unsubscribe. */
  subscribe(params: LocalRef & { listener: () => void }): () => void;
};

/** What the local state service reads from its runtime and tells it. */
export type LocalStateParams = {
  /** The index of a held view, or `undefined` while there is none. */
  indexOf: (view: ViewRef) => ViewIndex | undefined;
  /** A listener that threw: only that it happened. */
  onThrow: (thrown: unknown) => void;
  /** Whether the component's action is in flight: its state is then not to be changed. */
  isLocked: (ref: LocalRef) => boolean;
  /** Told after a field was edited, so what was said about it is no longer shown. */
  onFill: (params: LocalRef & { field: string }) => void;
};
