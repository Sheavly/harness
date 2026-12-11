import type { SettingLayerName } from '../host/setting-layers.types.js';

/**
 * The JSON Schema of `sheavly.json`, committed at the package root so an editor can validate a
 * manifest (`npm run schema -w @sheavly/extension`).
 */
export const MANIFEST_SCHEMA_FILE = 'sheavly.schema.json';

/** A grant is `<noun>:<verb>`, each part lowercase words joined by hyphens (`approval:as-tool`). */
export const GRANT_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*:[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** The namespace of what the core provides itself (`core.image`): no extension names its contributions in it. */
export const CORE_NAMESPACE = 'core';

/** The most entries one list of a manifest may hold. */
export const MAX_LIST_SIZE = 1000;

/** The largest `sheavly.json` `readManifest` reads: 256 KiB. */
export const MAX_MANIFEST_BYTES = 256 * 1024;

/** How many characters of a one-line reason (a `JSON.parse` snippet, an OS error) a message echoes. */
export const MAX_ECHOED_REASON = 300;

/** How many characters of one entry's name a message echoes. */
export const MAX_ECHOED_NAME = 64;

/** How many characters of the schema's problem list a message echoes. */
export const MAX_ECHOED_DETAILS = 2000;

/** The longest free text (a setting's description or string default, the `$schema` URL) a manifest may hold. */
export const MAX_TEXT_LENGTH = 1000;

/**
 * The order the layers of a settings file are read in, strongest first, for each `precedence` a
 * setting can declare: the first layer that sets the setting decides it, and the manifest's default
 * applies when none does. `user` is the order every setting has unless it says otherwise, so a
 * repository's file can never override the user's own; `workspace` puts the most specific layer
 * first. To add an order, add an entry: the manifest field, the JSON Schema and the layering all
 * derive from this table, and the manifest check that an order putting the workspace before the
 * user's own layers is only for a restricted project setting reads the table too.
 */
export const LAYER_ORDERS = {
  user: ['global', 'profile', 'workspace'],
  workspace: ['workspace', 'profile', 'global'],
} as const satisfies Record<string, readonly SettingLayerName[]>;

/** The user's own layers: what a repository's file must never be able to override unattended. */
export const USER_LAYERS: readonly SettingLayerName[] = ['global', 'profile'];

/** The `precedence` a setting has when its manifest declares none. */
export const DEFAULT_SETTING_PRECEDENCE = 'user';

/**
 * The words a setting's name may not contain as a whole segment (segments split on `-`, `_` and
 * `.`, compared case-insensitively): a setting holds no credential, so a name that reads like one
 * is refused. A segment match, not a substring one, so `keyboard-layout` passes and `api-key`
 * (segment `key`) does not; a plural (`tokens`) or a name in another language is not caught.
 */
export const CREDENTIAL_WORDS: readonly string[] = [
  'key',
  'token',
  'secret',
  'password',
  'credential',
  'passwd',
  'apikey',
  'pwd',
  'bearer',
  'passphrase',
  'auth',
  'accesstoken',
  'secretkey',
  'privatekey',
];

/**
 * Every control and format character (bidi controls, zero-width joiners) and the Unicode line and
 * paragraph separators, which a message must not carry from a file's content: any of them can end a
 * line of a terminal or a log.
 */
export const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;

/** The same, but the line break that separates the schema's problems. */
export const CONTROL_CHARACTERS_BUT_NEWLINE = /(?!\n)[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
