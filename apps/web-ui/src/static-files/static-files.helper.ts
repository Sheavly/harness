import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { ClientNotBuiltError } from '../errors/gateway.errors.js';
import {
  CLIENT_NOT_BUILT_MESSAGE,
  CONTENT_TYPES,
  INDEX_FILE_NAME,
  INDEX_PATH,
  MAX_STATIC_DEPTH,
  MAX_STATIC_FILE_BYTES,
  MAX_STATIC_FILES,
  SERVABLE_NAME,
} from './static-files.constants.js';
import type { StaticFile, StaticManifest } from './static-files.types.js';

async function addFile(params: {
  file: string;
  urlPath: string;
  files: Map<string, StaticFile>;
}): Promise<void> {
  const { file, urlPath, files } = params;
  const extension = path.extname(file).slice(1);

  if (!Object.hasOwn(CONTENT_TYPES, extension)) return;

  if (files.size >= MAX_STATIC_FILES) throw new ClientNotBuiltError(CLIENT_NOT_BUILT_MESSAGE);

  // A second look at the file itself (not at what a link points to) before it is read whole.
  const info = await lstat(file);

  if (!info.isFile()) return;

  if (info.size > MAX_STATIC_FILE_BYTES) throw new ClientNotBuiltError(CLIENT_NOT_BUILT_MESSAGE);

  files.set(urlPath, { type: CONTENT_TYPES[extension] ?? '', body: await readFile(file) });
}

async function collect(params: {
  directory: string;
  urlPrefix: string;
  depth: number;
  files: Map<string, StaticFile>;
}): Promise<void> {
  const { directory, urlPrefix, depth, files } = params;

  // A page that goes this deep is a mistake in the build, not something to serve part of.
  if (depth > MAX_STATIC_DEPTH) throw new ClientNotBuiltError(CLIENT_NOT_BUILT_MESSAGE);

  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!SERVABLE_NAME.test(entry.name)) continue;

    const urlPath = `${urlPrefix}/${entry.name}`;
    const full = path.join(directory, entry.name);

    // A directory entry that is a link reports as a link, not as a file or folder: it is skipped.
    if (entry.isDirectory()) {
      await collect({ directory: full, urlPrefix: urlPath, depth: depth + 1, files });
    } else if (entry.isFile()) {
      await addFile({ file: full, urlPath, files });
    }
  }
}

/**
 * Reads the built page once, at start, into the fixed list the gateway serves: regular files of a
 * known type whose names are plain, no links, no dot files. Nothing of a request ever reaches the
 * file system after this, so a path cannot name anything outside the list. `/` is the page.
 * @throws ClientNotBuiltError when the folder is missing, holds no `index.html` or is too large.
 */
export async function loadStaticManifest(params: { clientDir: string }): Promise<StaticManifest> {
  const files = new Map<string, StaticFile>();

  try {
    await collect({ directory: params.clientDir, urlPrefix: '', depth: 0, files });
  } catch (caughtError) {
    // A folder that is not there is the one expected failure: the page was never built.
    if ((caughtError as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ClientNotBuiltError(CLIENT_NOT_BUILT_MESSAGE, { cause: caughtError });
    }

    throw caughtError;
  }

  const index = files.get(`${INDEX_PATH}${INDEX_FILE_NAME}`);

  if (index === undefined) throw new ClientNotBuiltError(CLIENT_NOT_BUILT_MESSAGE);

  files.set(INDEX_PATH, index);

  return files;
}
