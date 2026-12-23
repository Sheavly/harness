import { access, constants } from 'node:fs/promises';
import { WELL_KNOWN_BROWSERS } from './driver.constants.js';
import { BrowserUnavailableError } from './driver.errors.js';

async function isRunnable(file: string): Promise<boolean> {
  return access(file, constants.X_OK).then(
    () => true,
    (caughtError: unknown) => {
      // A path that is not there or not runnable is not a browser; anything else is a real failure.
      if (caughtError instanceof Error && 'code' in caughtError) {
        return false;
      }

      throw caughtError;
    },
  );
}

/**
 * The browser program to start: the one the setting names, or else the first one found in the
 * usual places. A setting that names a program that cannot be run is an error, not a reason to
 * look elsewhere: the user chose that one. Nothing is ever downloaded; with none found, the
 * `BrowserUnavailableError` says how to install one.
 */
export async function findBrowserExecutable(params: {
  configured: string;
  isRunnable?: (file: string) => Promise<boolean>;
}): Promise<string> {
  const { configured, isRunnable: canRun = isRunnable } = params;

  if (configured !== '') {
    if (await canRun(configured)) {
      return configured;
    }

    throw new BrowserUnavailableError();
  }

  for (const candidate of WELL_KNOWN_BROWSERS) {
    if (await canRun(candidate)) {
      return candidate;
    }
  }

  throw new BrowserUnavailableError();
}
