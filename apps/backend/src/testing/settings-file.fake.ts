import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from 'vitest';
import type { SettingValue } from '@sheavly/extension/extension/extension.types';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { SettingsFileError } from '../errors/settings-file.errors.js';
import { readServedSettings } from '../harness/served-settings.helper.js';
import { runServer } from '../run-server/run-server.helper.js';

/** Where the global settings file of a user's folder `home` is. */
export const globalSettingsFile = (home: string): string => path.join(home, 'settings.json');

/** Where the settings file of profile `profile` in a user's folder `home` is. */
export const profileSettingsFile = (params: { home: string; profile: string }): string =>
  path.join(params.home, 'profiles', params.profile, 'settings.json');

/**
 * Test-only: a temporary user's folder per test (call it at the top of a describe or file), with
 * `write` for its global settings file, `read` for the settings the backend reads from it and
 * `startFailure` for the error a start (`runServer`) fails with there. `extra` is the environment
 * beside `SHEAVLY_HOME`.
 */
export function useSettingsHome() {
  const folders = useTempFolders({ prefix: 'backend-settings-', names: ['home'] });
  const env = (extra: Record<string, string | undefined> = {}) => ({
    SHEAVLY_HOME: folders.home,
    ...extra,
  });

  const startFailure = async (extra?: Record<string, string | undefined>): Promise<Error> => {
    const caught = await runServer({ env: env(extra), args: [] }).then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );

    if (!(caught instanceof Error)) throw new Error('the start did not fail');

    return caught;
  };

  return {
    file: () => globalSettingsFile(folders.home),
    /**
     * Writes `{ [key]: value }` and expects the start to fail with a `SettingsFileError` that names
     * the file and `key` and holds no digit run of `value` (a distinctive number or text).
     */
    expectRefusal: async (params: { key: string; value: SettingValue; leak: string }) => {
      await writeSettingsFile({
        file: globalSettingsFile(folders.home),
        settings: { [params.key]: params.value },
      });

      const caught = await startFailure();

      expect(caught).toBeInstanceOf(SettingsFileError);
      expect(caught.message).toContain(globalSettingsFile(folders.home));
      expect(caught.message).toContain(params.key);
      expect(caught.message).not.toContain(params.leak);
    },
    write: (settings: Parameters<typeof writeSettingsFile>[0]['settings']) =>
      writeSettingsFile({ file: globalSettingsFile(folders.home), settings }),
    read: (extra?: Record<string, string | undefined>) =>
      readServedSettings({ env: env(extra), args: [] }),
    startFailure,
  };
}

/**
 * Test-only: writes `file` (and its folders) as `{ "settings": settings }`, or as the text given
 * when `settings` is a string, for a file that is not valid.
 */
export async function writeSettingsFile(params: {
  file: string;
  settings: Readonly<Record<string, SettingValue>> | string;
}): Promise<void> {
  const { file, settings } = params;

  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, typeof settings === 'string' ? settings : JSON.stringify({ settings }));
}
