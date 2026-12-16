import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { DevServerError } from '../errors/gateway.errors.js';
import { VITE_ENV_FILE, VITE_NOT_FOUND_MESSAGE } from './dev-server.constants.js';

/**
 * The path Vite's client uses to import its own `env.mjs`: `/@fs/` and the real folder of the
 * installed `vite` package, then `dist/client/env.mjs`, as `encodeURI` writes it (what a browser
 * sends for a folder with a space; a plain folder is unchanged). Worked out from the package this
 * gateway resolves, which is the one the dev server of this workspace runs; no path of a request
 * takes part.
 * @throws DevServerError when `vite` is not installed here; the message names no path.
 */
export function resolveViteEnvPath(): string {
  let packageFile: string;

  try {
    packageFile = realpathSync(createRequire(import.meta.url).resolve('vite/package.json'));
  } catch (caughtError) {
    // `resolve` and `realpath` fail with a system error when the package is not there: the one
    // expected failure. Anything else is a bug.
    if ((caughtError as NodeJS.ErrnoException).code === undefined) throw caughtError;

    throw new DevServerError(VITE_NOT_FOUND_MESSAGE, { cause: caughtError });
  }

  return `/@fs${encodeURI(path.posix.join(path.dirname(packageFile), VITE_ENV_FILE))}`;
}
