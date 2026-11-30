import { z } from 'zod';
import type { Environment } from '@sheavly/core/environment/environment.types';
import type { SettingValue } from '@sheavly/extension/extension/extension.types';
import { SettingsFileError } from '../errors/settings-file.errors.js';
import { BACKEND_SETTING_PREFIX, BACKEND_SETTINGS } from './backend-settings.constants.js';
import { reportedFile } from './setting-layers.utils.js';

/** Whether `name` is in the backend's namespace in a settings file (a valid name or a typo). */
function isBackendSetting(name: string): boolean {
  return name.startsWith(BACKEND_SETTING_PREFIX);
}

/**
 * `values` without the backend's own settings. The layering gives every other name to the
 * extensions that declare it and refuses one nobody declares, so the backend's names are taken out
 * of a layer before it goes there: they are read from the global file at start (`backendEnvOf`),
 * and nowhere else.
 */
export function withoutBackendSettings(
  values: Readonly<Record<string, SettingValue>>,
): Record<string, SettingValue> {
  return Object.fromEntries(Object.entries(values).filter(([name]) => !isBackendSetting(name)));
}

/**
 * The backend settings of the global file `file`, as the environment variables the backend's
 * parsers read (`{ MAX_TURNS: '12' }`): a number or a boolean becomes its text. Throws a
 * `SettingsFileError` naming the file and the key, never the value, for a `backend.` name that is
 * not a backend setting (a typo must not be silently ignored) and for a list given as other than
 * a string. Other names are the extensions' and are left alone.
 */
export function backendEnvOf(params: {
  values: Readonly<Record<string, SettingValue>>;
  file: string;
}): Record<string, string> {
  const where = reportedFile(params.file);
  const env: Record<string, string> = {};

  for (const [name, value] of Object.entries(params.values)) {
    if (!isBackendSetting(name)) continue;

    const setting = BACKEND_SETTINGS.find((known) => known.key === name);

    if (setting === undefined) {
      const known = BACKEND_SETTINGS.map(({ key }) => key).join(', ');

      throw new SettingsFileError(
        `${where}: ${name} is not a backend setting (the backend settings are ${known})`,
      );
    }

    if (setting.list && typeof value !== 'string') {
      throw new SettingsFileError(`${where}: ${name} must be a string of comma-separated entries`);
    }

    env[setting.env] = String(value);
  }

  return env;
}

/**
 * The one source the backend's parsers read: `env`, with the file's value for each name `env` does
 * not set (unset or empty: an empty variable means unset). `fromFile` names the variables whose
 * value came from the file, so an error can say which of the two to fix.
 */
export function overlaidOnFile(params: {
  fileEnv: Readonly<Record<string, string>>;
  env: Environment;
}): {
  env: Environment;
  fromFile: ReadonlySet<string>;
} {
  const merged: Record<string, string | undefined> = { ...params.env };
  const fromFile = new Set<string>();

  for (const [name, value] of Object.entries(params.fileEnv)) {
    if (params.env[name] !== undefined && params.env[name] !== '') continue;

    merged[name] = value;
    fromFile.add(name);
  }

  return { env: merged, fromFile };
}

/**
 * Runs `parse` (a parser of the backend's settings), and when it fails only on values that came
 * from the file (`fromFile`), throws a `SettingsFileError` naming the file and the key, with the
 * schema's own fixed text for the problem and its variable's name replaced by the key. A schema
 * text never holds the value, so neither does the error. A failure on a value of the environment,
 * or any other error, is thrown as it is.
 */
export function namingTheFile<T>(params: {
  parse: () => T;
  fromFile: ReadonlySet<string>;
  file: string;
}): T {
  try {
    return params.parse();
  } catch (caughtError) {
    if (!(caughtError instanceof z.ZodError)) throw caughtError;

    const found = caughtError.issues.map((issue) => ({
      issue,
      setting: BACKEND_SETTINGS.find(({ env }) => env === issue.path[0]),
    }));
    const [first] = found;

    if (
      first?.setting === undefined ||
      !found.every(({ setting }) => setting !== undefined && params.fromFile.has(setting.env))
    ) {
      throw caughtError;
    }

    const { env, key } = first.setting;

    throw new SettingsFileError(
      `${reportedFile(params.file)}: ${key}: ${first.issue.message.replaceAll(env, key)}`,
    );
  }
}
