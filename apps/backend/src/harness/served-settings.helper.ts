import type { Environment } from '@sheavly/core/environment/environment.types';
import { parseSettingsFile } from '@sheavly/extension/host/settings-file.helper';
import { sheavlyHome } from '@sheavly/storage/home/home.helper';
import { SettingsFiles } from '@sheavly/storage/settings-file/settings-files.service';
import { SettingsFileError } from '../errors/settings-file.errors.js';
import { backendEnvOf, namingTheFile, overlaidOnFile } from './backend-settings.utils.js';
import type { ServedSettings } from './harness.types.js';
import { parseCliSettings, parseRequestEnv, parseRunEnv } from './settings.validator.js';

/** The backend's settings in the global file as environment variables, and the file's path. */
async function globalFileEnv(env: Environment): Promise<{
  fileEnv: Record<string, string>;
  file: string;
}> {
  const read = await new SettingsFiles({ root: sheavlyHome(env) }).readGlobal();

  // No file is no values, not an error.
  if (read === undefined) return { fileEnv: {}, file: '' };

  const parsed = parseSettingsFile({ text: read.text, source: read.file });

  if (!parsed.ok) throw new SettingsFileError(parsed.problem);

  return { fileEnv: backendEnvOf({ values: parsed.values, file: read.file }), file: read.file };
}

/**
 * What the backend reads at start: `--trust` and the run settings. The run settings come from one
 * source, the global settings file (`<SHEAVLY_HOME>/settings.json`, the `backend.*` names) overlaid
 * by `env`, so a value the environment sets, and sets non-empty, wins; the existing parsers then
 * run once over it. Every start path reads its settings here.
 *
 * Throws a `SettingsFileError` for a global file that cannot be used or a value in it that is
 * invalid (naming the file and the key, never the value), the storage error for a file that cannot
 * be read, an `UnknownArgumentError` for an argument that is not known, and the parser's own error
 * for an invalid value of the environment.
 */
export async function readServedSettings(params: {
  env: Environment;
  args: readonly string[];
}): Promise<ServedSettings> {
  const { env, args } = params;
  const cli = parseCliSettings({ env, args });
  const { fileEnv, file } = await globalFileEnv(env);
  const source = overlaidOnFile({ fileEnv, env });

  return {
    ...cli,
    ...namingTheFile({
      parse: () => ({ ...parseRunEnv(source.env), request: parseRequestEnv(source.env) }),
      fromFile: source.fromFile,
      file,
    }),
  };
}
