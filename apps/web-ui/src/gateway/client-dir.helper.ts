import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_FOLDER_FROM_GATEWAY, BUILT_CLIENT_FOLDER } from './gateway.constants.js';

/**
 * The folder the built page is in, for a caller that serves the page `npm run build` made: an
 * absolute path that may not exist yet, since `startGateway` is what says the page is not built.
 * It is the same folder whether this runs from source (`src/gateway`) or from the compiled
 * `dist/gateway`, because both sit two folders below the app's own.
 */
export function builtClientDir(): string {
  const appFolder = fileURLToPath(new URL(APP_FOLDER_FROM_GATEWAY, import.meta.url));

  return path.join(appFolder, BUILT_CLIENT_FOLDER);
}
