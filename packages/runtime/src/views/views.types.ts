import type { ViewComponent, ViewIssue } from '@sheavly/protocol/view/view.types';
import type {
  ViewHeader,
  ViewOwner,
  ViewPatchOp,
  ViewRefusalCode,
  ViewsState,
} from '@sheavly/protocol/views/views.types';
import type { REGISTRY_REFUSAL_CODES } from './views.constants.js';
import type { LiveView } from './views-live.service.js';

/**
 * Starts `callback` after `delayMs` and returns what cancels it. The registry takes it so that
 * its windows and notification lifetimes run on a clock a test drives, and is never given a
 * timer of its own.
 */
export type Schedule = (params: { callback: () => void; delayMs: number }) => () => void;

/** The limits of a registry: what one owner may write and hold in one conversation. */
export type ViewsLimits = {
  /** The most entries written for one owner. */
  ownerEntries: number;
  /** The most bytes the entries written for one owner hold. */
  ownerBytes: number;
  /** The most live views of one owner. */
  ownerViews: number;
};

/** A view as its owner puts it: the header, and a root that is checked before anything is written. */
export type ViewPutRequest = ViewHeader & { root: unknown };

/** A change to a view: operations by component id, checked before anything is written. */
export type ViewPatchRequest = { owner: ViewOwner; key: string; ops: readonly unknown[] };

/** What the views written for one owner have used: how many entries and how many bytes. */
export type OwnerSpent = { owner: ViewOwner; entries: number; bytes: number };

/** What the stored channel's entries build: the views, and what each owner has written. */
export type ViewsStored = { views: ViewsState; spent: OwnerSpent[] };

/** Why the registry refused a change: the protocol's reasons, or one only a registry has. */
export type ViewsRefusalCode = ViewRefusalCode | (typeof REGISTRY_REFUSAL_CODES)[number];

/**
 * A refused change: a code and where, and for a view that broke a bound, which bound at which
 * path. Never a value of the change. The view keeps its last good state and nothing was written.
 */
export type ViewsRefusal = { code: ViewsRefusalCode; path: string; issues?: ViewIssue[] };

/** The answer to a change: it was accepted (and will be written), or it was refused. */
export type ViewsResult = { ok: true } | { ok: false; refusal: ViewsRefusal };

/** What a live view needs from the registry that holds it: a clock, a way to write and to settle, and its end. */
export type LiveViewDeps = {
  schedule: Schedule;
  /** Tells the channel an entry, which gives it its place, time and order. */
  tell: (body: ViewsEntryBody) => void;
  /** Corrects the bytes an owner was admitted for to the bytes of the entry written. */
  settle: (params: { owner: ViewOwner; expected: number; actual: number }) => void;
  /** The view's notification ttl ran out. */
  expire: (view: LiveView) => void;
};

/** A put that passed every check: the header and root as the channel will hold them. */
export type CheckedPut = { header: ViewHeader; root: ViewComponent };

/** A patch that passed every check: the operations as parsed, and the root they make. */
export type CheckedPatch = { ops: ViewPatchOp[]; root: ViewComponent };

/** What an entry of the views channel says, before the channel gives it a place and a time. */
export type ViewsEntryBody = { type: string } & Record<string, unknown>;

/** A change a view has made that is not written yet: a whole new state, or operations to merge. */
export type PendingChange = { kind: 'put' } | { kind: 'patch'; ops: ViewPatchOp[] };
