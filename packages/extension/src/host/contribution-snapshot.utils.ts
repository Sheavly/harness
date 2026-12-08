import type { AttachmentFitter, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import type { ActionContribution } from '../action/action.types.js';
import { hasTextForm, isCoreMediaType } from '@sheavly/core/attachment/attachment.utils';
import { mediaTypeSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { Tool } from '@sheavly/core/tool/tool.types';
import { isInNamespace } from '@sheavly/protocol/extension/extension.utils';
import { extensionQualifiedNameSchema } from '@sheavly/protocol/extension/extension.validator';
import type { z } from 'zod';
import { NODE_KIND_CURSORS } from '../emit/emit.constants.js';
import type {
  EntryContribution,
  EventContribution,
  NodeKindContribution,
  NodeKindCursor,
  NoticeContribution,
  RecordedEmit,
  RecordedNodeKind,
} from '../emit/emit.types.js';
import { ExtensionContributionChangedError } from '../errors/extension.errors.js';
import type {
  ContributionKind,
  Contributions,
  HookContribution,
  InstructionContribution,
  RecordedWorkKind,
  StartableNodeKind,
  UndeclaredUse,
  WorkKindContribution,
} from '../extension/extension.types.js';
import type { ExtensionManifest } from '../manifest/manifest.types.js';
import { assertEveryActionServed, checkedAction } from './action-check.utils.js';
import { hasSafeParse, invalidContribution } from './contribution-check.utils.js';
import { assertDeclared, declaredNoticeTopics } from './declaration.utils.js';
import type {
  CheckedEntry,
  ContributedBy,
  ContributionSnapshot,
  RecordedHook,
} from './extension-host.types.js';
import { hookOf, isPlaced } from './hook-order.utils.js';
import {
  assertMayExtendPrompt,
  checkedBaseInstructions,
  checkedInstruction,
} from './instruction-check.utils.js';

/** A tool or work kind is checked as it is. */
function checkedAsIs<TItem extends { name: string }>(item: TItem) {
  return { name: item.name, item };
}

/**
 * An attachment type as the host will merge and hand it on: its name and media types read once,
 * the media types in a frozen copy, and `inspect` and `toText` delegating to the extension's own
 * type. A change of the name or the media types after the check is therefore neither merged nor
 * seen by the registry; the functions are read when called, as a tool's `execute` is.
 */
function checkedAttachmentType(params: { extension: string; type: AttachmentType }): {
  name: string;
  item: AttachmentType;
} {
  const { extension, type } = params;
  const name = type.name;
  const mediaTypes = Object.freeze(
    checkedMediaTypes({ extension, name, listed: type.mediaTypes, mayBeCore: false }),
  );

  // The functions are called by the run, so a type whose are not functions fails here, alone.
  if (typeof type.inspect !== 'function') {
    invalidContribution({ extension, name, problem: 'its inspect must be a function' });
  }

  if (type.toText !== undefined && typeof type.toText !== 'function') {
    invalidContribution({ extension, name, problem: 'its toText must be a function or absent' });
  }

  const textForm = hasTextForm(type) ? { toText: (file: TextFile) => type.toText(file) } : {};

  return {
    name,
    item: Object.freeze({ name, mediaTypes, inspect: (file) => type.inspect(file), ...textForm }),
  };
}

/**
 * An attachment fitter as the host will merge and hand it on: its name and media types read once,
 * the media types in a frozen copy, and `fit` delegating to the extension's own fitter, read when
 * called. A fitter may take the media types of the core's image type: that is what it is for.
 */
function checkedAttachmentFitter(params: { extension: string; fitter: AttachmentFitter }): {
  name: string;
  item: AttachmentFitter;
} {
  const { extension, fitter } = params;
  const name = fitter.name;
  const mediaTypes = Object.freeze(
    checkedMediaTypes({ extension, name, listed: fitter.mediaTypes, mayBeCore: true }),
  );

  if (typeof fitter.fit !== 'function') {
    invalidContribution({ extension, name, problem: 'its fit must be a function' });
  }

  return {
    name,
    item: Object.freeze({ name, mediaTypes, fit: (request) => fitter.fit(request) }),
  };
}

/**
 * The media types a type or a fitter lists, as a plain array of valid media types (the protocol's
 * rule: lowercase `type/subtype`), at least one and, for a type, none the core's own image type
 * takes (a fitter is for exactly those: it makes an image fit the type the core reads). Anything
 * else fails the contribution here, naming the extension, so one bad one fails alone instead of
 * the run's registry failing later for everyone.
 */
function checkedMediaTypes(params: {
  extension: string;
  name: string;
  listed: unknown;
  mayBeCore: boolean;
}): string[] {
  const { extension, name, listed, mayBeCore } = params;
  const problem = (message: string) => invalidContribution({ extension, name, problem: message });

  if (!Array.isArray(listed) || listed.length === 0) {
    return problem('its mediaTypes must be a list of at least one media type');
  }

  return listed.map((mediaType: unknown) => {
    if (typeof mediaType !== 'string' || !mediaTypeSchema.safeParse(mediaType).success) {
      return problem('each media type must be lowercase type/subtype');
    }

    if (!mayBeCore && isCoreMediaType(mediaType)) {
      return problem(`${mediaType} belongs to the image type the core provides`);
    }

    return mediaType;
  });
}

/** What a text form is given. */
type TextFile = Parameters<NonNullable<AttachmentType['toText']>>[0];

/** A frozen copy of a placed hook's constraint list, so a later change to the original shows nowhere. */
function frozenCopy(list: readonly string[] | undefined): readonly string[] | undefined {
  return list === undefined ? undefined : Object.freeze([...list]);
}

/**
 * A hook as the host will merge it: its name (read once), the hook and its own frozen copy of
 * `before` and `after`. Merging and ordering use the recorded name only.
 */
function checkedHook(contribution: HookContribution): {
  name: string;
  item: RecordedHook;
} {
  const hook = hookOf(contribution);
  const name = hook.name;
  const placed = isPlaced(contribution) ? contribution : undefined;

  return {
    name,
    item: Object.freeze({
      name,
      hook,
      before: frozenCopy(placed?.before),
      after: frozenCopy(placed?.after),
    }),
  };
}

/** One list of what was returned, each name read once and held to the manifest, as frozen entries. */
function checkedList<TContribution, TItem>(params: {
  extension: string;
  use: UndeclaredUse;
  allowed: readonly string[];
  declareIn: string;
  source: readonly TContribution[] | undefined;
  read: (contribution: TContribution) => { name: string; item: TItem };
}): readonly CheckedEntry<TItem>[] {
  const { source, read, ...declared } = params;
  const entries = [...(source ?? [])].map((original) => {
    const { name, item } = read(original);

    assertDeclared({ ...declared, name });

    return { name, original, item };
  });

  return Object.freeze(entries);
}

/**
 * What the emitter is armed from: each checked entry's recorded name, with its version and schema
 * read once, frozen. The name must be a qualified name in the extension's namespace and the
 * version a positive safe integer, as the protocol will read them, and the schema an object with
 * a `safeParse` function (so a second copy of zod passes); otherwise the contribution (and so the
 * activation) fails, naming the extension. The schema is held by reference.
 */
function recordedEmits(params: {
  extension: string;
  entries: readonly CheckedEntry<Versioned>[];
}): readonly RecordedEmit[] {
  const { extension, entries } = params;

  return Object.freeze(entries.map(({ name, item }) => recordedEmit({ extension, name, item })));
}

/** What every contribution with a name and a data schema carries. */
type Versioned = { version: number; schema: z.ZodType };

/** One checked entry as recorded: its name, version and schema validated (see `recordedEmits`). */
function recordedEmit(params: { extension: string; name: string; item: Versioned }): RecordedEmit {
  const { extension, name, item } = params;
  const { version, schema } = item;

  if (
    !extensionQualifiedNameSchema.safeParse(name).success ||
    !isInNamespace({ extension, name })
  ) {
    invalidContribution({ extension, name, problem: 'its name must be "<extension>.<name>"' });
  }

  if (!Number.isSafeInteger(version) || version < 1) {
    invalidContribution({ extension, name, problem: 'its version must be a positive integer' });
  }

  if (!hasSafeParse(schema)) {
    invalidContribution({ extension, name, problem: 'its schema must be a zod schema' });
  }

  return Object.freeze({ name, version, schema });
}

/**
 * The node kinds as recorded: each as `recordedEmits` records it, with its cursor read once and
 * defaulted to `sequence`. A cursor that is neither `sequence` nor `byte` fails the contribution.
 */
function recordedNodeKinds(params: {
  extension: string;
  entries: readonly CheckedEntry<NodeKindContribution>[];
}): readonly RecordedNodeKind[] {
  const { extension, entries } = params;
  const recorded = entries.map(({ name, item }) => {
    const cursor = item.cursor ?? 'sequence';

    if (!NODE_KIND_CURSORS.includes(cursor)) {
      invalidContribution({
        extension,
        name,
        problem: `its cursor must be one of ${NODE_KIND_CURSORS.join(', ')}`,
      });
    }

    return Object.freeze({ ...recordedEmit({ extension, name, item }), cursor });
  });

  return Object.freeze(recorded);
}

/**
 * The work kinds as recorded: each name with its completion read once. A completion that is
 * neither `finite` nor `service` fails the contribution, since it decides what a node of the kind
 * is held open for.
 */
function recordedWorkKinds(params: {
  extension: string;
  entries: readonly CheckedEntry<WorkKindContribution>[];
}): readonly RecordedWorkKind[] {
  const { extension, entries } = params;
  const recorded = entries.map(({ name, item }) => {
    const { completion } = item;

    if (completion !== 'finite' && completion !== 'service') {
      invalidContribution({
        extension,
        name,
        problem: 'its completion must be "finite" or "service"',
      });
    }

    return Object.freeze({ name, completion });
  });

  return Object.freeze(recorded);
}

/**
 * The node kinds the extension may start work of: those it contributed as a node kind and also as
 * a work kind of the same name, which is where the completion comes from, each with the version,
 * schema and cursor recorded at the check.
 */
export function startableNodeKinds(
  recorded: Pick<ContributionSnapshot['recorded'], 'nodeKinds' | 'workKinds'>,
): readonly StartableNodeKind[] {
  const { nodeKinds, workKinds } = recorded;

  return Object.freeze(
    nodeKinds.flatMap((nodeKind) =>
      workKinds
        .filter((workKind) => workKind.name === nodeKind.name)
        .map(({ completion }) => Object.freeze({ ...nodeKind, completion })),
    ),
  );
}

/**
 * Holds what an `activate` returned to its manifest and keeps what it checked: every tool, hook
 * (a placed hook by its inner hook's name), instruction section and work kind must be listed, its
 * name read exactly once, and every contribution field of `contributions` is read once here (the
 * instruction list is copied once, and that copy decides the grant, the checks and the merge).
 * Instruction sections also need the `system-prompt:extend` grant and a
 * valid text (`ExtensionInstructionError`), and are held as frozen `{ name, text }` copies. Listing more than it contributes is fine, since some are contributed only under options.
 * Throws an `ExtensionUndeclaredError` for the first not listed. The host merges and orders by the
 * names recorded in the returned snapshot, after `assertSnapshotUnchanged` in the same
 * synchronous step, so a list or name changed later is never merged unchecked. The item objects
 * themselves are not frozen. An event or notice is also recorded for the emitter by its recorded
 * name, with its version read once (`recordedEmits`); an invalid name or version throws too. A
 * node kind (held to `workKinds`) and an entry type (held to `emits.entries`) are checked and
 * recorded the same way, a kind with its cursor (default `sequence`).
 */
export function snapshotContributions(params: {
  manifest: ExtensionManifest;
  contributions: Contributions;
}): ContributionSnapshot {
  const { manifest, contributions } = params;
  const extension = manifest.name;
  const sources = {
    tools: contributions.tools,
    hooks: contributions.hooks,
    instructions: contributions.instructions,
    workKinds: contributions.workKinds,
    attachmentTypes: contributions.attachmentTypes,
    attachmentFitters: contributions.attachmentFitters,
    events: contributions.events,
    notices: contributions.notices,
    nodeKinds: contributions.nodeKinds,
    entries: contributions.entries,
    actions: contributions.actions,
  };

  // One copy of the one read: the grant, the section checks and the merge all use it, so a getter
  // or proxy that answers differently the second time decides nothing.
  const sections = [...(sources.instructions ?? [])];

  assertMayExtendPrompt({ manifest, sections });

  const events = checkedList({
    extension,
    use: 'event',
    allowed: manifest.emits.events,
    declareIn: 'emits.events',
    source: sources.events,
    read: (event: EventContribution) => ({ name: event.kind, item: event }),
  });
  const notices = checkedList({
    extension,
    use: 'notice',
    allowed: declaredNoticeTopics(manifest),
    declareIn: 'emits.modelFacingNotices (set it to true)',
    source: sources.notices,
    read: (notice: NoticeContribution) => ({ name: notice.topic, item: notice }),
  });
  const nodeKinds = checkedList({
    extension,
    use: 'node kind',
    allowed: manifest.workKinds,
    declareIn: 'workKinds',
    source: sources.nodeKinds,
    read: (nodeKind: NodeKindContribution) => ({ name: nodeKind.kind, item: nodeKind }),
  });
  const workKinds = checkedList<WorkKindContribution, WorkKindContribution>({
    extension,
    use: 'work kind',
    allowed: manifest.workKinds,
    declareIn: 'workKinds',
    source: sources.workKinds,
    read: checkedAsIs,
  });
  const attachmentTypes = checkedList({
    extension,
    use: 'attachment type',
    allowed: manifest.attachmentTypes,
    declareIn: 'attachmentTypes',
    source: sources.attachmentTypes,
    read: (type: AttachmentType) => checkedAttachmentType({ extension, type }),
  });
  const attachmentFitters = checkedList({
    extension,
    use: 'attachment fitter',
    allowed: manifest.attachmentFitters,
    declareIn: 'attachmentFitters',
    source: sources.attachmentFitters,
    read: (fitter: AttachmentFitter) => checkedAttachmentFitter({ extension, fitter }),
  });
  const entries = checkedList({
    extension,
    use: 'entry type',
    allowed: manifest.emits.entries,
    declareIn: 'emits.entries',
    source: sources.entries,
    read: (entry: EntryContribution) => ({ name: entry.type, item: entry }),
  });
  const actions = checkedList({
    extension,
    use: 'action',
    allowed: manifest.serves.actions,
    declareIn: 'serves.actions',
    source: sources.actions,
    read: (action: ActionContribution) => checkedAction({ extension, action }),
  });

  assertEveryActionServed({ manifest, entries: actions });

  return {
    nodeKinds,
    entries,
    actions,
    recorded: {
      nodeKinds: recordedNodeKinds({ extension, entries: nodeKinds }),
      entries: recordedEmits({ extension, entries }),
      workKinds: recordedWorkKinds({ extension, entries: workKinds }),
    },
    returned: contributions,
    sources,
    events,
    notices,
    emittable: {
      events: recordedEmits({ extension, entries: events }),
      notices: recordedEmits({ extension, entries: notices }),
    },
    tools: checkedList<Tool, Tool>({
      extension,
      use: 'tool',
      allowed: manifest.tools,
      declareIn: 'tools',
      source: sources.tools,
      read: checkedAsIs,
    }),
    hooks: checkedList({
      extension,
      use: 'hook',
      allowed: manifest.hooks,
      declareIn: 'hooks',
      source: sources.hooks,
      read: checkedHook,
    }),
    instructions: checkedList({
      extension,
      use: 'instruction',
      allowed: manifest.instructions,
      declareIn: 'instructions',
      source: sections,
      read: (section: InstructionContribution) => checkedInstruction({ extension, section }),
    }),
    baseInstructions: checkedBaseInstructions({ manifest, contributions }),
    workKinds,
    attachmentTypes,
    attachmentFitters,
  };
}

/** Throws the `ExtensionContributionChangedError` for `problem`. */
function changed(params: {
  extension: string;
  contribution: ContributionKind;
  problem: string;
}): never {
  throw new ExtensionContributionChangedError(params);
}

/** What a recorded contribution holds, as the drift check compares it; a cursor only for a node kind. */
type RecordedFields = RecordedEmit & { cursor?: NodeKindCursor | undefined };

/** Where a list's items now stand against what was recorded: `recorded[i]` belongs to entry `i`. */
type RecordedCheck<TItem> = {
  recorded: readonly RecordedFields[];
  fieldsOf: (item: TItem) => Omit<RecordedFields, 'name'>;
};

/** The fields of an event, notice or entry type that the drift check compares: version and schema. */
function unchanged(item: Versioned): Omit<RecordedFields, 'name'> {
  return { version: item.version, schema: item.schema };
}

/** Throws unless `entry`'s item still has the version, cursor and schema recorded for it. */
function assertRecordedUnchanged<TItem>(params: {
  extension: string;
  contribution: ContributionKind;
  entry: CheckedEntry<TItem>;
  check: RecordedCheck<TItem>;
  index: number;
}): void {
  const { extension, contribution, entry, check, index } = params;
  const was = check.recorded[index];
  const now = check.fieldsOf(entry.item);

  for (const field of ['version', 'cursor', 'schema'] as const) {
    if (was?.[field] !== now[field]) {
      changed({
        extension,
        contribution,
        problem: `the ${field} of "${entry.name}" changed after the check`,
      });
    }
  }
}

/**
 * One list still as checked: same list, same length, same entries, each name still the same and,
 * when `check` is given, each version, cursor and schema still as recorded.
 */
function assertListUnchanged<TItem>(params: {
  extension: string;
  contribution: ContributionKind;
  source: readonly unknown[] | undefined;
  current: readonly unknown[] | undefined;
  entries: readonly CheckedEntry<TItem>[];
  nameOf: (item: TItem) => string;
  check?: RecordedCheck<TItem>;
}): void {
  const { extension, contribution, source, current, entries, nameOf, check } = params;

  if (current !== source) changed({ extension, contribution, problem: 'the list was replaced' });

  if ((source?.length ?? 0) !== entries.length) {
    changed({
      extension,
      contribution,
      problem: `the list went from ${entries.length} to ${source?.length ?? 0} entries`,
    });
  }

  entries.forEach((entry, index) => {
    if (source?.[index] !== entry.original) {
      changed({
        extension,
        contribution,
        problem: `entry ${index} ("${entry.name}") was replaced`,
      });
    }

    const now = nameOf(entry.item);

    if (now !== entry.name) {
      changed({ extension, contribution, problem: `"${entry.name}" is now named "${now}"` });
    }

    if (check) assertRecordedUnchanged({ extension, contribution, entry, check, index });
  });
}

/**
 * Throws unless each attachment type, or each attachment fitter, still has the name and media
 * types recorded for it. The list was just checked to hold the same objects, so entry `index` is
 * the one checked, and the host's copy is compared with what the extension's own object says now.
 * `alsoDrifted` names what else a kind holds that can change (a type's text form).
 */
function assertMediaTypeOwnersUnchanged<
  TItem extends { name: string; mediaTypes: readonly string[] },
>(params: {
  extension: string;
  contribution: 'attachment type' | 'attachment fitter';
  entries: readonly CheckedEntry<TItem>[];
  live: readonly TItem[] | undefined;
  alsoDrifted?: (params: { live: TItem | undefined; item: TItem }) => string[];
}): void {
  const { extension, contribution, entries, live: lives, alsoDrifted } = params;

  entries.forEach((entry, index) => {
    const live = lives?.[index];
    // A value that is no longer a list is drift too, not an error for the whole activation.
    const now: unknown = live?.mediaTypes;
    const was = entry.item.mediaTypes;
    const sameTypes =
      Array.isArray(now) && now.length === was.length && now.every((type, at) => type === was[at]);
    const drifted = [
      ...(live?.name === entry.name ? [] : ['name']),
      ...(sameTypes ? [] : ['media types']),
      ...(alsoDrifted?.({ live, item: entry.item }) ?? []),
    ];

    if (drifted.length > 0) {
      changed({
        extension,
        contribution,
        problem: `the ${drifted.join(' and ')} of "${entry.name}" changed after the check`,
      });
    }
  });
}

/**
 * The extensions among `contributed` whose contributions are no longer what was checked, by name,
 * each with the `ExtensionContributionChangedError` that says what changed. Any other error (a
 * getter that throws) is not expected here and propagates.
 */
export function changedExtensions(contributed: readonly ContributedBy[]): Map<string, unknown> {
  const changedOnes = new Map<string, unknown>();

  for (const { extension, snapshot } of contributed) {
    try {
      assertSnapshotUnchanged({ extension, snapshot });
    } catch (caughtError) {
      if (!(caughtError instanceof ExtensionContributionChangedError)) throw caughtError;

      changedOnes.set(extension, caughtError);
    }
  }

  return changedOnes;
}

/**
 * Throws an `ExtensionContributionChangedError` unless what the extension returned is still what
 * `snapshotContributions` checked: the same lists with the same entries, each named as it was and,
 * for an event, notice, node kind or entry type, with the version, schema (and cursor) recorded.
 * Run it synchronously before merging, since the extension keeps its references.
 */
function assertSnapshotUnchanged(params: {
  extension: string;
  snapshot: ContributionSnapshot;
}): void {
  const { extension, snapshot } = params;
  const { returned, sources } = snapshot;

  assertListUnchanged({
    extension,
    contribution: 'tool',
    source: sources.tools,
    current: returned.tools,
    entries: snapshot.tools,
    nameOf: (tool) => tool.name,
  });
  assertListUnchanged({
    extension,
    contribution: 'hook',
    source: sources.hooks,
    current: returned.hooks,
    entries: snapshot.hooks,
    nameOf: (recorded) => recorded.hook.name,
  });
  assertListUnchanged({
    extension,
    contribution: 'instruction',
    source: sources.instructions,
    current: returned.instructions,
    entries: snapshot.instructions,
    nameOf: (section) => section.name,
  });
  assertListUnchanged({
    extension,
    contribution: 'work kind',
    source: sources.workKinds,
    current: returned.workKinds,
    entries: snapshot.workKinds,
    nameOf: (kind) => kind.name,
  });
  snapshot.workKinds.forEach((entry, index) => {
    if (entry.item.completion !== snapshot.recorded.workKinds[index]?.completion) {
      changed({
        extension,
        contribution: 'work kind',
        problem: `the completion of "${entry.name}" changed after the check`,
      });
    }
  });
  assertListUnchanged({
    extension,
    contribution: 'attachment type',
    source: sources.attachmentTypes,
    current: returned.attachmentTypes,
    entries: snapshot.attachmentTypes,
    nameOf: (type) => type.name,
  });
  assertMediaTypeOwnersUnchanged({
    extension,
    contribution: 'attachment type',
    entries: snapshot.attachmentTypes,
    live: sources.attachmentTypes,
    alsoDrifted: ({ live, item }) => (hasTextForm(live) === hasTextForm(item) ? [] : ['text form']),
  });
  assertListUnchanged({
    extension,
    contribution: 'attachment fitter',
    source: sources.attachmentFitters,
    current: returned.attachmentFitters,
    entries: snapshot.attachmentFitters,
    nameOf: (fitter) => fitter.name,
  });
  assertMediaTypeOwnersUnchanged({
    extension,
    contribution: 'attachment fitter',
    entries: snapshot.attachmentFitters,
    live: sources.attachmentFitters,
  });
  assertListUnchanged({
    extension,
    contribution: 'action',
    source: sources.actions,
    current: returned.actions,
    entries: snapshot.actions,
    nameOf: (action) => action.name,
  });
  snapshot.actions.forEach((entry, index) => {
    // The list holds the checked objects, and the host's copy is compared with what the extension's
    // own action says now: the schemas are held by reference, so they must be the same ones.
    const live = sources.actions?.[index];
    const drifted = [
      live?.name !== entry.name && 'name',
      live?.request !== entry.item.request && 'request schema',
      live?.response !== entry.item.response && 'response schema',
    ].filter(Boolean);

    if (drifted.length > 0) {
      changed({
        extension,
        contribution: 'action',
        problem: `the ${drifted.join(' and ')} of "${entry.name}" changed after the check`,
      });
    }
  });
  assertListUnchanged({
    extension,
    contribution: 'event',
    source: sources.events,
    current: returned.events,
    entries: snapshot.events,
    nameOf: (event) => event.kind,
    check: { recorded: snapshot.emittable.events, fieldsOf: unchanged },
  });
  assertListUnchanged({
    extension,
    contribution: 'notice',
    source: sources.notices,
    current: returned.notices,
    entries: snapshot.notices,
    nameOf: (notice) => notice.topic,
    check: { recorded: snapshot.emittable.notices, fieldsOf: unchanged },
  });
  assertListUnchanged({
    extension,
    contribution: 'node kind',
    source: sources.nodeKinds,
    current: returned.nodeKinds,
    entries: snapshot.nodeKinds,
    nameOf: (nodeKind) => nodeKind.kind,
    check: {
      recorded: snapshot.recorded.nodeKinds,
      fieldsOf: (nodeKind) => ({ ...nodeKind, cursor: nodeKind.cursor ?? 'sequence' }),
    },
  });
  assertListUnchanged({
    extension,
    contribution: 'entry type',
    source: sources.entries,
    current: returned.entries,
    entries: snapshot.entries,
    nameOf: (entry) => entry.type,
    check: { recorded: snapshot.recorded.entries, fieldsOf: unchanged },
  });
}
