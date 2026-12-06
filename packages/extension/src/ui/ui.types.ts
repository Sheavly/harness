import type { NodeId } from '@sheavly/protocol/node/node.types';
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

/** What `context.ui` offers an extension, built for it by the host and held to its manifest. */
export type ExtensionUi = {
  /** Puts a view, or replaces the extension's view of this key whole. */
  put(params: UiPutParams): ViewHandle;
  /** Shows a notification: a view on the `notification` surface that expires. */
  notify(params: UiNotifyParams): void;
};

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
  ui: ExtensionUi;
  /** Lets `ui` work: the host calls it once the extension's contributions passed the manifest check. */
  arm: () => void;
  /**
   * Ends the capability for good and removes the extension's views as `owner-stopped`. The host
   * calls it wherever it stops, drops or fails the extension; calling it again does nothing.
   */
  disarm: () => void;
};
