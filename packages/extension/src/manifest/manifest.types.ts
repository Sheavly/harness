import type { z } from 'zod';
import type { SettingTypes } from '../extension/extension.types.js';
import type { LAYER_ORDERS } from './manifest.constants.js';
import type { extensionManifestSchema } from './manifest.validator.js';
import type { settingTypes } from './setting-types.validator.js';

/**
 * A parsed `sheavly.json`, every optional field filled with its default. Types derive from the
 * schema, so what the file may hold and what code reads cannot drift.
 */
export type ExtensionManifest = z.infer<typeof extensionManifestSchema>;

/** One problem found by a check that spans fields: where it is and what is wrong. */
export type Problem = { path: (string | number)[]; message: string };

/** The type names a setting can declare: the keys of the setting-type table. */
export type SettingType = keyof typeof settingTypes;

/** The layer orders a setting can declare: the keys of the layer-order table. */
export type SettingPrecedence = keyof typeof LAYER_ORDERS;

/**
 * One setting declared in a manifest: its `default` has the type `type` names, one member of the
 * union for each type of the table. Written out because the schema is built from the table, which
 * a schema cannot infer a union from.
 */
export type SettingManifest = {
  [TType in SettingType]: {
    name: string;
    description: string;
    scope: 'user' | 'project';
    restricted: boolean;
    precedence: SettingPrecedence;
    type: TType;
    default: SettingTypes[TType];
  };
}[SettingType];
