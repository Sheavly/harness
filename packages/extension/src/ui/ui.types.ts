import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import type { ViewInline, ViewIssueCode, ViewTone } from '@sheavly/protocol/view/view.types';
import type { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import type { VIEW_SURFACES } from '@sheavly/protocol/views/views.constants';
import type { ViewsRefusalCode } from '@sheavly/runtime/views/views.types';
import type { ViewsRegistry } from '@sheavly/runtime/views/views-registry.service';
import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import type { z } from 'zod';
import type { HOST_UI_ISSUE_CODES } from './ui.constants.js';

/** Where a view goes: the protocol's surfaces. */
export type UiSurface = (typeof VIEW_SURFACES)[number];

/** Why a view was refused: the wire's own codes, what the host adds, and the registry's refusals. */
export type UiIssueCode = ViewIssueCode | (typeof HOST_UI_ISSUE_CODES)[number] | ViewsRefusalCode;

/** Where a view is wrong and why: a path of ids, indexes and field names, and a code. Never a value. */
export type UiIssue = { path: string; code: UiIssueCode };

/** Why a `context.ui` call was refused, as `ExtensionUiError.failure`. */
export type UiFailure =
  'not-activated' | 'deactivated' | 'no-sink' | 'undeclared' | 'invalid-view' | 'budget-exceeded';

/** What `context.ui.put` takes: where the view goes, which kind it is, and the authored view. */
export type UiPutParams = {
  /** Unique among this extension's views; lowercase letters, digits, `.`, `_` and `-`. */
  key: string;
  surface: UiSurface;
  /** The authoring shape (what `@sheavly/ui`'s builders make); the host normalises it. */
  view: AuthoredComponent;
  /** `<extension>.<name>`, one of the manifest's `ui.views`. Absent: the view has no kind. */
  kind?: string | undefined;
  /** One line, at most 120 characters; required on a panel and a notification. */
  title?: string | undefined;
  /** How long a notification stays, in milliseconds, 1,000 to 60,000; for a notification only. */
  ttl?: number | undefined;
  /** Draw with this node's card. */
  anchor?: { node: NodeId } | undefined;
};

/** What `context.ui.notify` takes: a title, and what the notification says. */
export type UiNotifyParams = {
  /** One line, at most 120 characters. */
  title: string;
  /** What it says; the title when absent. */
  body?: ViewInline | undefined;
  tone?: ViewTone | undefined;
  /** In milliseconds, 1,000 to 60,000; `DEFAULT_NOTIFY_TTL_MS` when absent. */
  ttl?: number | undefined;
};

/** A component's id as an author writes it: a plain string of the protocol's id pattern, checked by the host. */
export type UiComponentId = z.input<typeof componentIdSchema>;

/** What a step of the pipeline answers: the checked value, or the issues, at most `MAX_UI_ISSUES`. */
export type UiChecked<TValue> = { ok: true; value: TValue } | { ok: false; issues: UiIssue[] };

/** A change an author asks of a view, before it is checked: the component to take is named by id. */
export type AuthoredOp =
  | { op: 'replace'; id: UiComponentId; with: unknown }
  | { op: 'append'; id: UiComponentId; items: unknown }
  | { op: 'remove'; id: UiComponentId };

/**
 * One view an extension has put, to change or remove. Each call runs the whole pipeline before
 * anything is written and throws an `ExtensionUiError` when refused, leaving the view as it was.
 * After the host stops the extension every method throws `deactivated`.
 */
export type ViewHandle = {
  /** Replaces the component with this `id` by another (it may change type, and take a free id). */
  replace(id: UiComponentId, component: AuthoredComponent): void;
  /**
   * Adds to the component with this `id`: components to a container, rows to a table or lines to a
   * log (raw lines, normalised like a log's own). At most 200 items.
   */
  append(id: UiComponentId, items: readonly unknown[]): void;
  /** Takes the component with this `id` out of its list or table. */
  remove(id: UiComponentId): void;
  /** Replaces the whole view, keeping its key, kind, surface, title, ttl and anchor. */
  put(view: AuthoredComponent): void;
  /** Removes the view. */
  close(): void;
};

/** What `context.ui` offers an extension to show views with, built for it by the host and held to its manifest. */
export type ExtensionViewWriter = {
  /** Puts a view, or replaces the extension's view of this key whole. */
  put(params: UiPutParams): ViewHandle;
  /** Shows a notification: a view on the `notification` surface that expires. */
  notify(params: UiNotifyParams): void;
};

/** An optional surface an attached UI says it draws; `transcript` is implied and never listed. */
export type PresenceSurface = AttachedUiCapabilities['surfaces'][number];

/** An extended component an attached UI says it draws natively; the core ones are implied. */
export type PresenceComponent = AttachedUiCapabilities['components'][number];

/** A live source an attached UI says it can follow. */
export type PresenceSource = AttachedUiCapabilities['sources'][number];

/**
 * Which UIs are attached to the conversation, as one aggregate: how many follow its views, and
 * the union of what they say they draw. A snapshot: it never changes after it is read. `surfaces`
 * holds only the optional surfaces, since `transcript` is always drawn. A UI attached without
 * saying what it draws counts in `subscribers` and adds nothing to the sets. With nobody
 * attached, and for a host that tells nothing, it is `{ subscribers: 0 }` and empty sets, so a
 * reader that needs a UI (a prompt) finds none and fails closed.
 */
export type Presence = {
  subscribers: number;
  surfaces: ReadonlySet<PresenceSurface>;
  components: ReadonlySet<PresenceComponent>;
  sources: ReadonlySet<PresenceSource>;
};

/**
 * What a listener of `onPresence` is: it may be async. What it throws, or what a promise it
 * returns rejects with, is reported and never rethrown; nothing waits for the promise.
 */
export type PresenceListener = (presence: Presence) => unknown;

/**
 * Where the host reads which UIs are attached: the conversation's own record of its
 * subscriptions. Kept behind `context.ui`, so an extension cannot reach what feeds it. `subscribe`
 * calls `listener` with the new presence each time it changes, never otherwise, and returns a stop
 * that is safe to call twice.
 */
export type ExtensionPresenceSource = {
  snapshot(): Presence;
  subscribe(listener: PresenceListener): () => void;
};

/**
 * What the app supplies as `ExtensionHostOptions.presence`: the source, and where to tell what an
 * extension's listener did wrong (it threw, or returned a promise that rejected). The reporter is
 * required with the source, so an app that gives one cannot forget the other; it may throw, or be
 * async and reject, which is warned and goes no further.
 */
export type ExtensionPresenceOption = {
  source: ExtensionPresenceSource;
  report: (error: unknown) => unknown;
};

/** What `context.ui` offers an extension to learn which UIs are attached. */
export type ExtensionPresence = {
  /**
   * Which UIs are attached now. An extension that decides whether something can be shown (a
   * prompt, a live view) reads it; it never changes what a view holds, which is the same for every
   * UI. Throws `undeclared` when the manifest has no `ui` section, `not-activated` before
   * `activate` returned and `deactivated` after the host stopped the extension.
   */
  presence: () => Presence;
  /**
   * Calls `listener` with the new presence each time the aggregate changes (not with the current
   * one), synchronously, on the turn of whatever changed it (a subscribe request): a listener that
   * blocks stalls that request and the host cannot stop it. Returns a stop, safe to call twice. A
   * listener that throws anything, or returns a promise that rejects, never breaks the host,
   * another listener or the change that told it: the error is told to the app's reporter and
   * nothing is rethrown. At most `MAX_PRESENCE_LISTENERS` at once (`budget-exceeded` past it, a
   * stop frees a slot); the same function twice is two listeners. The host removes the listeners of
   * an extension it stops. Refused as `presence` is.
   *
   * Presence is a claim, not a check: a UI says what it draws, and one that died without a trace
   * still counts until the server notices its connection is gone.
   */
  onPresence: (listener: PresenceListener) => () => void;
};

/** What `context.ui` offers an extension: its views and the presence of the UIs. */
export type ExtensionUi = ExtensionViewWriter & ExtensionPresence;

/**
 * What the host needs to write views: the registry of the conversation (the methods an extension's
 * calls and its stopping use, never the whole registry) and a way to tell which nodes an extension
 * owns. Supplied by the app as `ExtensionHostOptions.views`.
 */
export type ExtensionViewsSink = {
  registry: Pick<ViewsRegistry, 'put' | 'patch' | 'remove' | 'removeOwner'>;
  /** Whether `node` is a node of a kind in `extension`'s namespace, which it may bind entries of. */
  ownsNode: (params: { extension: string; node: NodeId }) => boolean;
};

/** What the checks hold an extension's views to, read once from its manifest. */
export type UiPolicy = {
  extension: string;
  kinds: ReadonlySet<string>;
  surfaces: ReadonlySet<string>;
  actions: ReadonlySet<string>;
  streams: ReadonlySet<string>;
  proposed: ReadonlySet<string>;
  ownsNode: (node: NodeId) => boolean;
};

/** The capability the host builds for one extension, and the switches it flips around its life. */
export type UiCapability = {
  ui: ExtensionViewWriter;
  /** Lets `ui` work: the host calls it once the extension's contributions passed the manifest check. */
  arm: () => void;
  /**
   * Ends the capability for good and removes the extension's views as `owner-stopped`. The host
   * calls it wherever it stops, drops or fails the extension; calling it again does nothing.
   */
  disarm: () => void;
};

/** The presence half of `context.ui` for one extension, with the switches the host flips around its life. */
export type PresenceCapability = {
  /** The functions `context.ui` gets, for the host to spread in beside the ones that write views. */
  api: ExtensionPresence;
  /** Lets `presence` and `onPresence` work, once the extension's contributions passed the check. */
  arm: () => void;
  /** Ends it for good and stops every listener the extension registered; calling it again does nothing. */
  disarm: () => void;
};
