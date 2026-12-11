import type { SettingType } from './manifest.types.js';
import { settingTypes } from './setting-types.validator.js';

/** The type names of the table, in the order it lists them. */
export function settingTypeNames(): SettingType[] {
  return Object.keys(settingTypes) as SettingType[];
}

/**
 * `items` as the non-empty tuple zod's unions take, for a list built from the setting-type table.
 * The compiler cannot see that the table has entries; an empty list would make zod throw when the
 * union is built, at load, never later.
 */
export function nonEmpty<TItem>(items: readonly TItem[]): [TItem, ...TItem[]] {
  return items as [TItem, ...TItem[]];
}

/** Whether `value` is a valid value of the setting type `type`, as a settings file would hold it. */
export function isValueOfType(params: { type: SettingType; value: unknown }): boolean {
  return settingTypes[params.type].value.safeParse(params.value).success;
}

/**
 * The first type of the table `value` is a valid value of, or `undefined` for a value of none: how
 * a message names the type of a value that does not match its declaration.
 */
export function typeOfValue(value: unknown): SettingType | undefined {
  return settingTypeNames().find((type) => isValueOfType({ type, value }));
}
