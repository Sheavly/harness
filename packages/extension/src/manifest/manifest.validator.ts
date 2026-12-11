import {
  EXTENSION_NAME_PATTERN,
  MAX_EXTENSION_NAME_CHARS,
  QUALIFIED_NAME_PATTERN,
} from '@sheavly/protocol/extension/extension.constants';
import { RESERVED_EXTENSION_NAMES } from '@sheavly/protocol/node/node.constants';
import { isReservedExtensionName } from '@sheavly/protocol/node/node.utils';
import { z } from 'zod';
import { HOST_OFFERED_GRANTS } from '../instructions/instructions.constants.js';
import { manifestUiSchema } from './manifest-ui.validator.js';
import { uiProblems } from './manifest-ui.utils.js';
import {
  coreNamespaceProblems,
  exactNameProblems,
  outsideNamespace,
  repeats,
  reservedNameProblems,
  wildcardProblems,
  workKindShapeProblems,
} from './manifest-names.utils.js';
import {
  CREDENTIAL_WORDS,
  DEFAULT_SETTING_PRECEDENCE,
  GRANT_PATTERN,
  MAX_LIST_SIZE,
  MAX_TEXT_LENGTH,
} from './manifest.constants.js';
import type { Problem, SettingManifest, SettingPrecedence } from './manifest.types.js';
import { settingPrecedenceNames, workspaceOutranksUser } from './setting-precedence.utils.js';
import { nonEmpty } from './setting-types.utils.js';
import { settingTypes } from './setting-types.validator.js';

/** What the cross-field checks read: the manifest as the object schema parsed it. */
type Fields = {
  name: string;
  dependsOn: string[];
  services: {
    requires: string[];
    optional: string[];
    provides: string[];
    grants?: Record<string, string[]> | undefined;
  };
  settings: {
    name: string;
    scope: 'user' | 'project';
    restricted: boolean;
    precedence: SettingPrecedence;
  }[];
  tools: string[];
  hooks: string[];
  instructions: string[];
  workKinds: string[];
  attachmentTypes: string[];
  attachmentFitters: string[];
  emits: { events: string[]; entries: string[] };
  serves: { actions: string[] };
  ui: { views: string[]; surfaces: string[]; streams: string[]; proposed: string[] };
  grants?: string[] | undefined;
};

const kebabName = z
  .string()
  .max(MAX_EXTENSION_NAME_CHARS)
  .regex(EXTENSION_NAME_PATTERN, 'must be lowercase words joined by hyphens');

const qualifiedName = z
  .string()
  .max(MAX_EXTENSION_NAME_CHARS)
  .regex(QUALIFIED_NAME_PATTERN, 'must be <extension>.<name>, lowercase words joined by hyphens');

/** A service name matches by exact name, so it is a kebab name and never a wildcard. */
const serviceName = z
  .string()
  .max(MAX_EXTENSION_NAME_CHARS)
  .refine(
    (name) => !name.includes('*'),
    'a service name cannot contain "*": services match by exact name',
  )
  .regex(EXTENSION_NAME_PATTERN, 'must be lowercase words joined by hyphens');

/** A verb-level capability a host service understands: `<noun>:<verb>`, in lowercase kebab parts. */
const grantName = z
  .string()
  .max(MAX_EXTENSION_NAME_CHARS)
  .regex(GRANT_PATTERN, 'must be <noun>:<verb>, each lowercase words joined by hyphens');

const names = z
  .array(z.string().min(1).max(MAX_EXTENSION_NAME_CHARS))
  .max(MAX_LIST_SIZE)
  .default([]);

const extensionNames = z.array(kebabName).max(MAX_LIST_SIZE).default([]);

const serviceNames = z.array(serviceName).max(MAX_LIST_SIZE).default([]);

const settingBase = {
  name: qualifiedName,
  description: z.string().min(1).max(MAX_TEXT_LENGTH),
  /** Who may set it: `user` from the user's own files only, `project` also from a workspace's `.sheavly/settings.json`. */
  scope: z.enum(['user', 'project']).default('user'),
  /** A `project` setting a workspace may set only when the workspace is trusted. */
  restricted: z.boolean().default(false),
  /** Which layer decides when several set it: a key of the layer-order table, `user` by default. */
  precedence: z.enum(nonEmpty(settingPrecedenceNames())).default(DEFAULT_SETTING_PRECEDENCE),
};

/**
 * A setting's declaration: its `default` must be of its `type`, so the two are one union, with a
 * member for each type of the setting-type table. The cast gives the union the type written out
 * in `SettingManifest`: a schema built from a table cannot infer one.
 */
const settingSchema = z.discriminatedUnion(
  'type',
  nonEmpty(
    Object.entries(settingTypes).map(([type, schemas]) =>
      z.strictObject({ ...settingBase, type: z.literal(type), default: schemas.default }),
    ),
  ),
) as z.ZodType<SettingManifest>;

/**
 * Names listed twice, or wildcards written wrongly, in tools, hooks, instructions, work kinds and
 * attachment types.
 */
function contributionProblems(fields: Fields): Problem[] {
  return [
    ...exactNameProblems({ path: ['instructions'], list: fields.instructions }),
    ...reservedNameProblems({ path: ['instructions'], list: fields.instructions }),
    ...repeats({ path: ['tools'], list: fields.tools }),
    ...repeats({ path: ['hooks'], list: fields.hooks }),
    ...outsideNamespace({ path: ['workKinds'], list: fields.workKinds, extension: fields.name }),
    ...workKindShapeProblems({
      path: ['workKinds'],
      list: fields.workKinds,
      extension: fields.name,
    }),
    ...repeats({ path: ['workKinds'], list: fields.workKinds }),
    ...exactNameProblems({ path: ['attachmentTypes'], list: fields.attachmentTypes }),
    ...outsideNamespace({
      path: ['attachmentTypes'],
      list: fields.attachmentTypes,
      extension: fields.name,
    }),
    ...coreNamespaceProblems({ path: ['attachmentTypes'], list: fields.attachmentTypes }),
    ...repeats({ path: ['attachmentTypes'], list: fields.attachmentTypes }),
    ...exactNameProblems({ path: ['attachmentFitters'], list: fields.attachmentFitters }),
    ...outsideNamespace({
      path: ['attachmentFitters'],
      list: fields.attachmentFitters,
      extension: fields.name,
    }),
    ...coreNamespaceProblems({ path: ['attachmentFitters'], list: fields.attachmentFitters }),
    ...repeats({ path: ['attachmentFitters'], list: fields.attachmentFitters }),
    ...repeats({ path: ['instructions'], list: fields.instructions }),
    ...wildcardProblems({ path: ['tools'], list: fields.tools, allowBare: false }),
    ...wildcardProblems({ path: ['hooks'], list: fields.hooks, allowBare: true }),
    ...wildcardProblems({ path: ['workKinds'], list: fields.workKinds, allowBare: false }),
  ];
}

/** A dependency on the extension itself, and the same dependency twice. */
function dependencyProblems(fields: Fields): Problem[] {
  const own = fields.dependsOn.flatMap((name, index) =>
    name === fields.name
      ? [{ path: ['dependsOn', index], message: 'an extension cannot depend on itself' }]
      : [],
  );

  return [...own, ...repeats({ path: ['dependsOn'], list: fields.dependsOn })];
}

/** A service listed twice in a list, or both required and optional. */
function serviceProblems(fields: Fields): Problem[] {
  const { requires, optional, provides } = fields.services;
  const both = optional.flatMap((name, index) =>
    requires.includes(name)
      ? [{ path: ['services', 'optional', index], message: `"${name}" is already in requires` }]
      : [],
  );

  return [
    ...repeats({ path: ['services', 'requires'], list: requires }),
    ...repeats({ path: ['services', 'optional'], list: optional }),
    ...repeats({ path: ['services', 'provides'], list: provides }),
    ...both,
  ];
}

/**
 * The grants a provided service declares: only for a service in `provides`, each once, and never
 * one the host offers itself (it needs no service, so a service cannot claim it).
 */
function serviceGrantProblems(fields: Fields): Problem[] {
  const { provides, grants = {} } = fields.services;

  return Object.entries(grants).flatMap(([service, list]) => {
    const path = ['services', 'grants', service];
    const unprovided = provides.includes(service)
      ? []
      : [
          {
            path,
            message: `"${service}" is not in services.provides: only a provided service can declare grants`,
          },
        ];
    const hostOwned = list.flatMap((grant, index) =>
      HOST_OFFERED_GRANTS.includes(grant)
        ? [{ path: [...path, index], message: `"${grant}" is a grant the host offers itself` }]
        : [],
    );

    return [...unprovided, ...repeats({ path, list }), ...hostOwned];
  });
}

/** A setting whose name has a credential word as a whole segment: a setting holds no credential. */
function credentialNameProblems(settings: Fields['settings']): Problem[] {
  return settings.flatMap(({ name }, index) => {
    const segments = name
      .slice(name.indexOf('.') + 1)
      .toLowerCase()
      .split(/[-_.]/);
    const word = segments.find((segment) => CREDENTIAL_WORDS.includes(segment));

    return word === undefined
      ? []
      : [
          {
            path: ['settings', index, 'name'],
            message: `"${name}" looks like a credential ("${word}"): a setting holds no credential, so rename it`,
          },
        ];
  });
}

/** A `restricted` setting is read from a workspace, so it must be `project`: on a `user` one it protects nothing. */
function restrictedProblems(settings: Fields['settings']): Problem[] {
  return settings.flatMap(({ restricted, scope }, index) =>
    restricted && scope === 'user'
      ? [
          {
            path: ['settings', index, 'restricted'],
            message:
              'a restricted setting must have scope "project": a "user" setting is never read from a workspace',
          },
        ]
      : [],
  );
}

/**
 * A precedence that reads the workspace before the user's own layers lets a repository's file
 * override the user, so it is only for a setting a workspace may set at all (`project`) and only
 * while it is trusted (`restricted`).
 */
function precedenceProblems(settings: Fields['settings']): Problem[] {
  return settings.flatMap(({ precedence, restricted, scope }, index) =>
    workspaceOutranksUser(precedence) && !(restricted && scope === 'project')
      ? [
          {
            path: ['settings', index, 'precedence'],
            message: `precedence "${precedence}" reads the workspace before the user's own settings, so the setting must have scope "project" and be restricted: an untrusted repository must not override the user`,
          },
        ]
      : [],
  );
}

/** Settings are named `<extension>.<setting>`, once each, `restricted` only on a `project` one, and a precedence that lets a workspace win only on a restricted one. */
function settingProblems(fields: Fields): Problem[] {
  const list = fields.settings.map((setting) => setting.name);

  return [
    ...outsideNamespace({ path: ['settings'], list, extension: fields.name }),
    ...repeats({ path: ['settings'], list }),
    ...credentialNameProblems(fields.settings),
    ...restrictedProblems(fields.settings),
    ...precedenceProblems(fields.settings),
  ];
}

/**
 * Events and entry types are `<extension>.<kind>` in the extension's own namespace, once each;
 * an action is a kebab name (the route carries the extension), once.
 */
function reservedProblems(fields: Fields): Problem[] {
  const { events, entries } = fields.emits;
  const { actions } = fields.serves;

  return [
    ...outsideNamespace({ path: ['emits', 'events'], list: events, extension: fields.name }),
    ...repeats({ path: ['emits', 'events'], list: events }),
    ...outsideNamespace({ path: ['emits', 'entries'], list: entries, extension: fields.name }),
    ...repeats({ path: ['emits', 'entries'], list: entries }),
    ...repeats({ path: ['serves', 'actions'], list: actions }),
  ];
}

/** Every problem the field schemas cannot see, because it relates one field to another. */
function crossFieldProblems(fields: Fields): Problem[] {
  return [
    ...dependencyProblems(fields),
    ...serviceProblems(fields),
    ...serviceGrantProblems(fields),
    ...settingProblems(fields),
    ...contributionProblems(fields),
    ...reservedProblems(fields),
    ...uiProblems(fields),
    ...repeats({ path: ['grants'], list: fields.grants ?? [] }),
  ];
}

/**
 * `sheavly.json`: what an extension needs and contributes, as data, so something can read it
 * without running the extension. Unknown keys are rejected, so a typo does not silently declare
 * nothing. Every field but `name` is optional and defaults to empty.
 */
export const extensionManifestSchema = z
  .strictObject({
    /** The JSON Schema the file follows, for editors. */
    $schema: z.string().max(MAX_TEXT_LENGTH).optional(),
    name: kebabName.refine((name) => !isReservedExtensionName(name), {
      error: `a name of ${RESERVED_EXTENSION_NAMES.join(', ')} belongs to the harness's own node kinds and channels, so an extension cannot take it`,
    }),
    dependsOn: extensionNames,
    services: z
      .strictObject({
        requires: serviceNames,
        optional: serviceNames,
        provides: serviceNames,
        /**
         * The grants each provided service understands, by service name (a key must be in
         * `provides`). A service that declares grants is provided per consumer
         * (`services.provideFor`), so it can enforce them. Absent means none.
         */
        grants: z.record(serviceName, z.array(grantName).max(MAX_LIST_SIZE)).optional(),
      })
      .prefault({}),
    settings: z.array(settingSchema).max(MAX_LIST_SIZE).default([]),
    tools: names,
    hooks: names,
    /**
     * The system-prompt sections it may contribute, by exact name. Needs the `system-prompt:extend`
     * grant; the host refuses an undeclared section.
     */
    instructions: names,
    workKinds: names,
    /**
     * The attachment types it may contribute (the file formats it makes a run understand), by
     * exact name, `<extension>.<name>`. The host refuses a type that is not declared.
     */
    attachmentTypes: z.array(qualifiedName).max(MAX_LIST_SIZE).default([]),
    /**
     * The attachment fitters it may contribute (what makes an image past the model's limit fit,
     * scaled or in tiles), by exact name, `<extension>.<name>`. The host refuses one that is not
     * declared.
     */
    attachmentFitters: z.array(qualifiedName).max(MAX_LIST_SIZE).default([]),
    /**
     * Enforced by the host: an event kind the extension contributes must be listed in `events`,
     * and a notice needs `modelFacingNotices`; `emit` refuses what is not declared.
     */
    emits: z
      .strictObject({
        events: z.array(qualifiedName).max(MAX_LIST_SIZE).default([]),
        /** The entry types its nodes' channels may carry, as `<extension>.<name>`. */
        entries: z.array(qualifiedName).max(MAX_LIST_SIZE).default([]),
        modelFacingNotices: z.boolean().default(false),
      })
      .prefault({}),
    /**
     * The verb-level capabilities the extension asks of the host's per-extension services. The
     * host fails the activation of an extension that names a grant no supplied service offers,
     * or one whose service it does not read; each service enforces its own grants. The host
     * offers `system-prompt:extend` and `system-prompt:replace` itself: they need no service.
     */
    grants: z.array(grantName).max(MAX_LIST_SIZE).optional(),
    /**
     * Enforced by the host: the actions it serves to a UI, by exact name, a lowercase kebab name
     * (the extension's name is already in the route's path, so it is not repeated). The host
     * refuses an action contributed but not listed here, and one listed but not contributed.
     */
    serves: z
      .strictObject({ actions: z.array(kebabName).max(MAX_LIST_SIZE).default([]) })
      .prefault({}),
    /**
     * Enforced by the host: what the extension may show with `context.ui`. A view whose kind,
     * surface or stream is not listed, or that uses a component it did not propose, is refused.
     */
    ui: manifestUiSchema,
  })
  .check((context) => {
    for (const { path, message } of crossFieldProblems(context.value)) {
      context.issues.push({ code: 'custom', message, path, input: context.value });
    }
  });
