import type { AttachmentFitter, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import type { Hook } from '@sheavly/core/hook/hook.types';
import type { Tool } from '@sheavly/core/tool/tool.types';
import type { ActionContribution, RecordedAction } from '../action/action.types.js';
import type {
  EntryContribution,
  EventContribution,
  NodeKindContribution,
  ExtensionEmitSink,
  NoticeContribution,
  RecordedEmit,
  RecordedNodeKind,
} from '../emit/emit.types.js';
import type { ExtensionActivationError } from '../errors/extension.errors.js';
import type {
  Contributions,
  Extension,
  HostService,
  InstructionContribution,
  RecordedWorkKind,
  ServiceConsumer,
  ServiceInstance,
  SettingValue,
  WorkKindContribution,
} from '../extension/extension.types.js';
import type { ExtensionLiveOption } from '../live/live.types.js';
import type { SettingPrecedence, SettingType } from '../manifest/manifest.types.js';
import type { ExtensionPresenceOption, ExtensionViewsSink } from '../ui/ui.types.js';
import type { SettingSource } from './setting-layers.types.js';

/** Builds the instance of one per-extension service for a consuming extension, if it has one to give. */
export type ServiceFactory = (consumer: ServiceConsumer) => ServiceInstance | undefined;

/**
 * Each grant a service declares, with the names of the services that declare it: a service the
 * host supplies, or one an extension's manifest offers under `services.grants`. A grant the host
 * offers itself (`system-prompt:extend`) lists `HOST_PROVIDER`, which needs no service.
 */
export type GrantCatalogue = ReadonlyMap<string, readonly string[]>;

/** What an extension host needs: the extensions, and what the app supplies to them. */
export type ExtensionHostOptions = {
  extensions: readonly Extension[];
  /**
   * Run-level services the app supplies (`hostService`): every extension can read them without a
   * dependency, and `host.service` reads them too. An extension cannot provide the same key.
   */
  services?: readonly HostService[] | undefined;
  /**
   * The user's setting values by setting name. Checked at construction: a name no extension
   * declares, or a value of another type than the declared default's, throws.
   */
  settings?: Readonly<Record<string, SettingValue>> | undefined;
  /**
   * The layer each value in `settings` came from, by setting name (`layerSettings(...).sources`),
   * for `SettingInfo.source`. A name it does not list reads as `default`; the host does not
   * check it against `settings`.
   */
  settingSources?: Readonly<Record<string, SettingSource>> | undefined;
  /**
   * Whether the user trusts the code of a `project` extension. Without it, project extensions are
   * skipped. Builtin extensions never ask.
   */
  isTrusted?: ((extension: Extension) => boolean | Promise<boolean>) | undefined;
  /**
   * Where the host sends what an extension emits, once checked: the app routes an event to its
   * session's stream and a notice to the session's model. Not a service, so an extension that
   * only holds the emit capability cannot reach it and emit under another's name. An extension
   * with the `sessions` run service can still `publish` or `queueNotice` itself, bypassing the
   * declaration and naming any extension in the envelope; only narrower services close that.
   * The session an emit names can be any session of the run. Without a sink, an emit throws.
   */
  emit?: ExtensionEmitSink | undefined;
  /**
   * Where the host writes the views an extension puts with `context.ui`, once checked: the
   * conversation's views registry, and a way to tell which nodes an extension owns. Not a service,
   * so an extension cannot reach the registry and name another owner: the host stamps the owner.
   * The host removes an extension's views when it stops it. Without it, a `context.ui` call throws
   * `no-sink`.
   */
  views?: ExtensionViewsSink | undefined;
  /**
   * Where the host reads which UIs are attached to the conversation, for `context.ui.presence()`
   * and `onPresence`. Not a service, so an extension cannot reach it. The host removes an
   * extension's listeners when it stops it. Without it nobody is ever attached as far as an
   * extension can tell: presence is empty and no listener is called, so what needs a UI fails
   * closed. It carries the reporter a listener's failure is told to (an error it threw, or a
   * promise it returned that rejected), which is required with the source: nothing is rethrown.
   */
  presence?: ExtensionPresenceOption | undefined;
  /**
   * Where the host sends the live frames an extension pushes with `context.live`, once checked,
   * with the reporter a failing sink is told to and the clock the frame rate counts on. Not a
   * service, so an extension cannot reach it. The host closes an extension's streams when it stops
   * it. Without it a `context.live.frames` call throws `no-sink`.
   */
  live?: ExtensionLiveOption | undefined;
};

/**
 * Every extension's contributions, merged in activation order. Hooks are then placed by their
 * `before`/`after` constraints.
 */
export type MergedContributions = {
  tools: readonly Tool[];
  hooks: readonly Hook[];
  /** Frozen `{ name, text }` copies taken at the check, in activation order. */
  instructions: readonly InstructionContribution[];
  /** The one replacement for the generic base, if an extension holds it; at most one may. */
  baseInstructions: string | undefined;
  /** The extension that holds `baseInstructions`, for a host that must refuse it by name. */
  baseInstructionsBy: string | undefined;
  workKinds: readonly WorkKindContribution[];
  /**
   * The attachment types, each the host's own frozen copy taken at the check (name and media types
   * read once), in activation order. A media type has one owner.
   */
  attachmentTypes: readonly AttachmentType[];
  /**
   * The attachment fitters, each the host's own frozen copy taken at the check (name and media
   * types read once), in activation order. A media type has one owner.
   */
  attachmentFitters: readonly AttachmentFitter[];
  events: readonly EventContribution[];
  notices: readonly NoticeContribution[];
  /** The node kinds as recorded at the check (names, versions, cursors), one owner each. */
  nodeKinds: readonly RecordedNodeKind[];
  /** The entry types as recorded at the check, one owner each. */
  entries: readonly RecordedEmit[];
  /**
   * The actions of every extension, each the host's own frozen copy taken at the check (name read
   * once, schemas held by reference, the handler delegating to the extension's own), with the
   * extension that serves it. An action name is unique within its extension.
   */
  actions: readonly RecordedAction[];
};

/** A setting an activated extension declared, with the value in effect. */
export type SettingInfo = {
  extension: string;
  name: string;
  description: string;
  /** The declared type, so a UI knows how to show or edit the value. */
  type: SettingType;
  default: SettingValue;
  /** The user's value if the host was given one, otherwise the default. */
  value: SettingValue;
  /** The layer the value comes from: `default` unless the host was given a source for the name. */
  source: SettingSource;
  /** Whether a workspace's file may set it (`project`) or only the user's own files (`user`). */
  scope: 'user' | 'project';
  /** Whether a workspace may set it only while it is trusted. */
  restricted: boolean;
  /** Which layer decides when several set it. */
  precedence: SettingPrecedence;
};

/**
 * A hook as the host recorded it at the check: the name read once, the hook, and its own frozen
 * copy of the placement. Merging and ordering use `name`, never `hook.name`.
 */
export type RecordedHook = {
  name: string;
  hook: Hook;
  before: readonly string[] | undefined;
  after: readonly string[] | undefined;
};

/** One contribution as the host checked it: the name read once, and the item that carried it. */
export type CheckedEntry<TItem> = {
  name: string;
  /** What the extension returned, to see later that it is still there. */
  original: unknown;
  /** What the host merges: the original, or for a placed hook a copy with its own constraints. */
  item: TItem;
};

/**
 * What an `activate` returned, taken when the host checked it against the manifest: frozen lists
 * of checked entries, and the objects they were read from, so a change after the check shows.
 */
export type ContributionSnapshot = {
  returned: Contributions;
  sources: {
    tools: Contributions['tools'];
    hooks: Contributions['hooks'];
    instructions: Contributions['instructions'];
    workKinds: Contributions['workKinds'];
    attachmentTypes: Contributions['attachmentTypes'];
    attachmentFitters: Contributions['attachmentFitters'];
    events: Contributions['events'];
    notices: Contributions['notices'];
    nodeKinds: Contributions['nodeKinds'];
    entries: Contributions['entries'];
    actions: Contributions['actions'];
  };
  /** Each item is the host's own frozen copy: the name read once, the schemas by reference. */
  actions: readonly CheckedEntry<ActionContribution>[];
  tools: readonly CheckedEntry<Tool>[];
  hooks: readonly CheckedEntry<RecordedHook>[];
  /** Each item is the host's own frozen copy, its text read and validated once. */
  instructions: readonly CheckedEntry<InstructionContribution>[];
  /** The replacement base, read once and validated; strings are immutable. */
  baseInstructions: string | undefined;
  workKinds: readonly CheckedEntry<WorkKindContribution>[];
  /** Each item is the host's own frozen copy: the name and media types read once. */
  attachmentTypes: readonly CheckedEntry<AttachmentType>[];
  /** Each item is the host's own frozen copy: the name and media types read once. */
  attachmentFitters: readonly CheckedEntry<AttachmentFitter>[];
  events: readonly CheckedEntry<EventContribution>[];
  notices: readonly CheckedEntry<NoticeContribution>[];
  /**
   * What the emitter is armed from: each event kind and notice topic by its recorded name, with
   * the version read once and validated. Never re-read from the live objects.
   */
  emittable: { events: readonly RecordedEmit[]; notices: readonly RecordedEmit[] };
  nodeKinds: readonly CheckedEntry<NodeKindContribution>[];
  entries: readonly CheckedEntry<EntryContribution>[];
  /** The node kinds and entry types by recorded name, version and cursor, and the work kinds by name and completion, read once. */
  recorded: {
    nodeKinds: readonly RecordedNodeKind[];
    entries: readonly RecordedEmit[];
    workKinds: readonly RecordedWorkKind[];
  };
};

/** One extension's checked contributions, with whose they are. */
export type ContributedBy = { extension: string; snapshot: ContributionSnapshot };

/** An extension that did not activate, and why, so a UI can say so. */
export type SkippedExtension =
  | {
      extension: string;
      /** `untrusted`: its code is not trusted. `dependency`: an extension it depends on did not activate. */
      reason: 'untrusted' | 'dependency';
    }
  | {
      extension: string;
      /** `service`: a service its manifest requires is neither supplied by the host nor provided by a dependency. */
      reason: 'service';
      /** The required services nobody offered it, for a message that says what to add. */
      missing: readonly string[];
    };

/** How one extension's activation went. */
export type ActivationStep =
  | { kind: 'closed' }
  | { kind: 'skipped'; skipped: SkippedExtension }
  | { kind: 'failed'; error: ExtensionActivationError }
  | { kind: 'activated'; snapshot: ContributionSnapshot };

/** What one `activate` call has recorded so far. */
export type ActivationProgress = {
  contributed: ContributedBy[];
  failed: ExtensionActivationError[];
  skipped: SkippedExtension[];
  lateDeactivationErrors: unknown[];
  /** Extensions that did not activate: what depends on them is skipped. */
  unavailable: Set<string>;
};

/** What activating the extensions produced. One extension failing never stops the others. */
export type ActivationResult = {
  contributions: MergedContributions;
  /** The extensions that activated, in activation order. */
  active: readonly string[];
  /** The settings of the extensions that activated, with the value in effect. */
  settings: readonly SettingInfo[];
  /**
   * Those whose `activate` threw, or that used or contributed what their manifest does not declare
   * (the `cause` is then an `ExtensionUndeclaredError`).
   */
  failed: readonly ExtensionActivationError[];
  skipped: readonly SkippedExtension[];
  /**
   * Errors from the `deactivate` of an extension the host stopped without `deactivate()` knowing
   * it: one that finished activating after `deactivate()` had closed the host, or one whose
   * contributions its manifest does not declare. When the host was closed meanwhile, `active` and
   * `contributions` are empty too.
   */
  lateDeactivationErrors: readonly unknown[];
};
