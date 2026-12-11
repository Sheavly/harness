import { z } from 'zod';
import { MAX_SETTING_VALUE_CHARS } from '../host/settings-file.constants.js';
import { MAX_LIST_SIZE, MAX_TEXT_LENGTH } from './manifest.constants.js';

/**
 * The types a setting can have, the one place that defines them. Each entry says what a value of
 * the type may be in a settings file (`value`) and what a manifest may declare as its default
 * (`default`); the manifest schema, the settings-file schema, the check of a value against its
 * declaration and the TypeScript types (`SettingTypes`, `SettingValue`) are all derived from it.
 * To add a type, add one entry: the compiler then points at what else must know about it.
 */
export const settingTypes = {
  string: {
    value: z.string().max(MAX_SETTING_VALUE_CHARS),
    default: z.string().max(MAX_TEXT_LENGTH),
  },
  number: { value: z.number(), default: z.number() },
  boolean: { value: z.boolean(), default: z.boolean() },
  'string-list': {
    value: z.array(z.string().max(MAX_SETTING_VALUE_CHARS)).max(MAX_LIST_SIZE).readonly(),
    default: z.array(z.string().max(MAX_TEXT_LENGTH)).max(MAX_LIST_SIZE).readonly(),
  },
};
