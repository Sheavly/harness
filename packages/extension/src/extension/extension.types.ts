import type { z } from 'zod';
import type { AttachmentFitter, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import type { Hook } from '@sheavly/core/hook/hook.types';
import type { Tool } from '@sheavly/core/tool/tool.types';
import type { ActionContribution } from '../action/action.types.js';
import type {
  EntryContribution,
  EventContribution,
  ExtensionEmit,
  NodeKindContribution,
  NoticeContribution,
  RecordedNodeKind,
} from '../emit/emit.types.js';
import type { ExtensionLive } from '../live/live.types.js';
import type {
  ExtensionManifest,
  SettingPrecedence,
  SettingType,
} from '../manifest/manifest.types.js';
import type { settingTypes } from '../manifest/setting-types.validator.js';
import type { ExtensionUi } from '../ui/ui.types.js';

/** What an extension can contribute or provide, as named in collision messages. */
export type ContributionKind =
  | 'tool'
  | 'hook'
  | 'work kind'
  | 'setting'
  | 'service'
  | 'event'
  | 'notice'
  | 'node kind'
  | 'entry type'
  | 'instruction'
  | 'base instructions'
  | 'attachment type'
  | 'attachment fitter'
  | 'media type'
  | 'action';

/**
 * Where an extension's code comes from. `builtin` ships with the harness; `project` is code from
 * the user's repo, which runs only once the workspace is trusted. It is a declaration by whoever
 * loads the extension, not something the host can verify: the app that embeds an extension
 * vouches for its code, and only the code it loads from a repo is declared `project`.
 */
export type ExtensionOrigin = 'builtin' | 'project';

/**
 * A typed name for a service one extension provides and others read. The type parameter is only
 * for the compiler: it never exists at runtime.
 */
export type ServiceKey<TService> = {
  readonly name: string;
  readonly phantom?: TService | undefined;
};

/**
 * The extension a per-extension service is built for (a host `hostServiceFor` or an extension's
 * `provideFor`): its name and the host's sealed manifest. It is a frozen snapshot the host makes
 * once per extension: the extension itself holds the same object when it reads its own service,
 * so no member can be reassigned or redefined, and a scope that keeps it never reads another
 * identity than the one it was built for.
 */
export type ServiceConsumer = {
  readonly name: string;
  readonly manifest: ExtensionManifest;
  /**
   * The names of the tools the extension contributed, as the host recorded and checked them after
   * `activate` returned. A live answer from the host's state table, closed over the extension's
   * name: empty while `activate` runs, and empty again once the extension is stopped, rolled back
   * or failed, so a scope that holds it never vouches for a tool that is not running.
   */
  readonly contributedTools: () => readonly string[];
  /**
   * The node kinds the extension may start work of: each one it contributed as a node kind and as
   * a work kind of the same name, with that work kind's completion, as recorded at the check. Live
   * like `contributedTools`: empty while `activate` runs and once the extension is stopped, rolled
   * back or failed.
   */
  readonly contributedNodeKinds: () => readonly StartableNodeKind[];
};

/** What a service factory builds for one extension: the value it reads and how to switch it off. */
export type ServiceInstance<TService = unknown> = {
  value: TService;
  /**
   * Called by the host wherever it disarms the extension it was built for (deactivate, roll-back,
   * a failed activation), and when the extension that provides the service stops, so a value
   * never outlives its provider. Afterwards a value that was handed out must refuse use. Runs
   * once and should not throw: if it does, the host contains the error (every other instance is
   * still disarmed and every extension still stops) and reports it with the errors of
   * `deactivate()`, or with `lateDeactivationErrors` when it happens while activating. A
   * `disarm` that hangs without returning blocks the stop. One that returns a promise (an async
   * function satisfies `() => void`) is not awaited: if it rejects, the host collects the
   * rejection when it settles, which can be after the stop returned, and the next `deactivate()`
   * that runs after that returns it.
   */
  disarm?: (() => void) | undefined;
};

/**
 * A service the host (the app) supplies to the run: readable by every extension, with no
 * dependency. Either one shared `value`, or a factory (`hostServiceFor`) the host calls once per
 * extension that reads it, declaring the `grants` its values enforce.
 */
export type HostService =
  | { name: string; value: unknown }
  | {
      name: string;
      /** The `<noun>:<verb>` grants an extension's manifest may ask for from this service. */
      grants: readonly string[];
      /**
       * Builds the value for `extension`, or returns `undefined` when this run has none to give
       * (an output store the app does not have): the service then reads as not provided, so
       * `find` answers `undefined`, while its grants stay known to manifests that ask for them.
       */
      forExtension: (extension: ServiceConsumer) => ServiceInstance | undefined;
    };

/**
 * The service registry as one extension sees it: it adds its own services and reads what it
 * depends on, plus every service the host supplies.
 */
export type Services = {
  /**
   * Makes `value` available under `key` to the extensions that depend on this one. Throws when
   * another extension, or the host, already provides `key`, naming both.
   */
  provide: <TService>(key: ServiceKey<TService>, value: TService) => void;
  /**
   * Like `provide`, but the value is built per extension that reads it, so the provider knows who
   * calls it and can enforce the grants its manifest's `services.grants` declares for this
   * service (`requireGrant` over `consumer.manifest.grants`). `create` runs lazily, once per
   * consuming extension, on its first `get` or `find`, and the same value comes back on every
   * later read. A provider reading its own key is a consumer like any other. `disarm` runs when
   * the consumer or the provider stops, is rolled back or fails; it should not throw (the host
   * contains and reports an error it does). Throws like
   * `provide` for a key not in `services.provides` or one another extension or the host
   * provides. A service that declares grants must be provided this way: `provide` throws.
   */
  provideFor: <TService>(params: {
    key: ServiceKey<TService>;
    create: (consumer: ServiceConsumer) => ServiceInstance<TService>;
  }) => void;
  /**
   * The service under `key`. Throws when it is not provided, or provided by an extension this one
   * does not depend on (declare it in `dependsOn`, so activation order guarantees it exists). A
   * service the host supplies is always readable.
   */
  get: <TService>(key: ServiceKey<TService>) => TService;
  /**
   * Like `get`, but `undefined` when nobody provides `key`. For a service of an extension this one
   * does not depend on it returns `undefined` until that extension has activated and throws
   * afterwards, so its answer is order-dependent: `dependsOn` what you `find`.
   */
  find: <TService>(key: ServiceKey<TService>) => TService | undefined;
};

/** A kind of background work an extension adds: its name and whether it ends by itself. */
export type WorkKindContribution = {
  /** Unique across all extensions, `<extension>.<kind>` by convention. */
  name: string;
  description: string;
  /** `finite` ends and can be awaited; `service` runs until stopped. */
  completion: 'finite' | 'service';
};

/**
 * A work kind as the host recorded it when it checked the contribution: the name and completion
 * read once, frozen, never read again from the object the extension holds.
 */
export type RecordedWorkKind = Pick<WorkKindContribution, 'name' | 'completion'>;

/**
 * A node kind the extension may start, as the host recorded it: the node kind's name, version,
 * schema and cursor, and the completion of the work kind of the same name. Read once at the check,
 * frozen, never read again from the objects the extension holds.
 */
export type StartableNodeKind = RecordedNodeKind & Pick<RecordedWorkKind, 'completion'>;

/** The value type each setting `type` of a manifest stands for, from the setting-type table. */
export type SettingTypes = {
  [TType in keyof typeof settingTypes]: z.infer<(typeof settingTypes)[TType]['value']>;
};

/** The values a setting can have: a value of any type of the setting-type table. */
export type SettingValue = SettingTypes[keyof SettingTypes];

/**
 * A typed key for a setting the manifest declares, made with `settingKey`. Its name, default and
 * description are the manifest's; the type parameter is the type of its value.
 */
export type SettingKey<TValue extends SettingValue> = {
  /** Unique across all extensions, `<extension>.<setting>`. */
  readonly name: string;
  readonly description: string;
  /** The declared type: what a value must be, checked against the table. */
  readonly type: SettingType;
  /** The value when the user sets none; its type is the type the user's value must have. */
  readonly default: TValue;
  /** `project`: a workspace's `.sheavly/settings.json` may set it; `user`: only the user's own files. */
  readonly scope: 'user' | 'project';
  /** A `project` setting a workspace may set only while the workspace is trusted. */
  readonly restricted: boolean;
  /** Which layer decides it when several set it: the order is the manifest's `precedence`. */
  readonly precedence: SettingPrecedence;
};

/** What an extension did that its manifest must declare, as named in `ExtensionUndeclaredError`. */
export type UndeclaredUse =
  | 'service get'
  | 'service find'
  | 'service provide'
  | 'tool'
  | 'hook'
  | 'work kind'
  | 'event'
  | 'notice'
  | 'node kind'
  | 'entry type'
  | 'instruction'
  | 'attachment type'
  | 'attachment fitter'
  | 'action'
  | 'grant';

/** The settings an extension declared, as it reads them. */
export type Settings = {
  /**
   * The user's value for `key` when the host was given one, otherwise its default. Throws an
   * `ExtensionSettingError` for a key this extension did not declare in `settings`.
   */
  get: <TValue extends SettingValue>(key: SettingKey<TValue>) => TValue;
};

/**
 * A hook with where it goes among the run's hooks. `before` and `after` name other hooks by
 * `hook.name`; a name that is not in the run is ignored.
 */
export type PlacedHook = {
  hook: Hook;
  before?: readonly string[] | undefined;
  after?: readonly string[] | undefined;
};

/** A hook as an extension contributes it: bare (activation order) or placed (`placeHook`). */
export type HookContribution = Hook | PlacedHook;

/**
 * A section of the system prompt an extension contributes. The host adds no header or
 * separator of its own, so `text` carries its own heading.
 */
export type InstructionContribution = {
  /** Unique across all extensions; the manifest's `instructions` declares it. */
  name: string;
  /** Non-blank, at most `MAX_INSTRUCTION_CHARS` characters. */
  text: string;
};

/**
 * What an extension adds to a run. Contributions add to the loop and never own it: nothing here
 * replaces a core module. Instruction sources contribute as hooks (`createInstructionHook`);
 * `instructions` are sections of the system prompt itself and need the `system-prompt:extend`
 * grant.
 */
export type Contributions = {
  tools?: readonly Tool[] | undefined;
  hooks?: readonly HookContribution[] | undefined;
  /** System-prompt sections, each named in the manifest's `instructions`. */
  instructions?: readonly InstructionContribution[] | undefined;
  /**
   * Replaces the generic base of the system prompt (never the other sections nor the app's own
   * instructions). Needs the `system-prompt:replace` grant, no manifest name, and at most one
   * extension per run may contribute it. Non-blank, at most `MAX_INSTRUCTION_CHARS` characters.
   */
  baseInstructions?: string | undefined;
  workKinds?: readonly WorkKindContribution[] | undefined;
  /**
   * File formats it makes the run understand (a PDF, a spreadsheet): each checks the bytes of its
   * media types and may give a text form. Each name must be in the manifest's `attachmentTypes`,
   * and no media type may be taken by two types of the run.
   */
  attachmentTypes?: readonly AttachmentType[] | undefined;
  /**
   * What makes an image past the model's limit fit (scaled, or in tiles), for the media types it
   * can decode: the run asks one when a file is kept, instead of refusing the image. Each name must
   * be in the manifest's `attachmentFitters`, and no media type may be taken by two fitters of the
   * run. The core decodes nothing, so a fitter must bound its own work (see `AttachmentFitter`).
   */
  attachmentFitters?: readonly AttachmentFitter[] | undefined;
  /** Event kinds it may emit (`context.emit.event`); each must be in the manifest's `emits.events`. */
  events?: readonly EventContribution[] | undefined;
  /** Notice topics it may emit (`context.emit.notice`); needs `emits.modelFacingNotices`. */
  notices?: readonly NoticeContribution[] | undefined;
  /** Node kinds it declares and records; each must be a work kind its manifest declares. */
  nodeKinds?: readonly NodeKindContribution[] | undefined;
  /** Entry types of its nodes' channels; each must be in the manifest's `emits.entries`. */
  entries?: readonly EntryContribution[] | undefined;
  /**
   * Actions it serves to a UI (`defineAction`): the request and response schemas and the handler
   * of each. The names are exactly the manifest's `serves.actions`: the host refuses one that is
   * not listed and one listed that is not contributed.
   */
  actions?: readonly ActionContribution[] | undefined;
};

/** What `activate` receives. */
export type ExtensionContext = {
  /** The extension's own name, for messages. */
  extension: string;
  services: Services;
  /** The values of the settings this extension declared. */
  settings: Settings;
  /**
   * Emits events and model-facing notices under this extension's name. Usable once `activate` has
   * returned its contributions and the host has checked them, so call it from tools, hooks and
   * background work, not while activating.
   */
  emit: ExtensionEmit;
  /**
   * Puts and changes views on the surfaces its manifest's `ui` declares, as the authoring shapes
   * of `@sheavly/ui`, under this extension's name. Usable like `emit`: from tools, hooks and
   * background work once `activate` has returned and passed the host's check, refused with an
   * `ExtensionUiError` before that, after the host stopped the extension, and without a views
   * sink; the host removes the extension's views when it stops.
   */
  ui: ExtensionUi;
  /**
   * Streams live frames (images) to the UIs that follow the conversation, on the streams its
   * manifest's `ui.streams` declares. Usable like `ui`; nothing is stored, and the host closes
   * the extension's streams when it stops. See `ExtensionLive`.
   */
  live: ExtensionLive;
  /** Aborted when the session ends while the extension is still activating. */
  signal: AbortSignal;
};

/**
 * What an author gives `defineExtension`: the manifest (`sheavly.json`, read with
 * `readManifest`) that declares what the extension needs and contributes, and the code. The name,
 * dependencies and settings are the manifest's alone, never repeated here.
 */
export type ExtensionDefinition = {
  manifest: ExtensionManifest;
  /** Default `builtin`. A `project` extension is skipped unless the workspace is trusted. */
  origin?: ExtensionOrigin | undefined;
  activate: (context: ExtensionContext) => Contributions | Promise<Contributions>;
  deactivate?: (() => void | Promise<void>) | undefined;
};

/**
 * One unit of what a run includes. The framework puts no category or policy on it: what an
 * extension can and cannot do is its own to define. The host activates extensions in dependency
 * order, merges their contributions and fails on two with the same name. `activate` runs once per
 * session; `deactivate` runs once when the session ends, in reverse order. The host also holds
 * the extension to its manifest: reading, providing or contributing what it does not declare
 * fails its activation.
 */
export type Extension = Omit<ExtensionDefinition, 'manifest'> & {
  /** What it declares; the fields below are derived from it. */
  manifest: ExtensionManifest;
  /** Unique, kebab-case. Others name it in `dependsOn`. */
  name: string;
  /** Extensions that must activate first, by name. Their services become readable. */
  dependsOn: readonly string[];
  /** The settings it declares, so the host can validate the user's values before it activates. */
  settings: readonly SettingKey<SettingValue>[];
};
