import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { FormatVersion } from '@sheavly/core/store/format.types';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { StorageFileError } from '../errors/storage.errors.js';
import { readJsonFile, writeJsonFile } from '../json-file/json-file.helper.js';
import { FORMAT_FILE, MAX_FORMAT_FILE_BYTES } from './format-version.constants.js';
import { formatFileSchema } from './format-version.validator.js';

/**
 * The version in conversation folder `folder`'s `format.json`, or `undefined` when it has none (a
 * conversation of the form before versions, or one never written). Reads nothing else and writes
 * nothing. Throws a `StorageFileError` for a file that cannot be read, is over
 * `MAX_FORMAT_FILE_BYTES`, is not JSON or is not `{ "version": <whole number> }`: a version file is
 * never taken for absent.
 */
export async function readFormatVersion(params: {
  folder: string;
}): Promise<FormatVersion | undefined> {
  const file = path.join(params.folder, FORMAT_FILE);

  await assertSmall(file);

  const stored = await readJsonFile({ file, schema: formatFileSchema, holdsSecrets: false });

  return stored?.version;
}

/**
 * Sets conversation folder `folder`'s version to `version`, atomically: the file is written beside
 * and renamed over, so a crash leaves the old version or the new one. The caller moves a
 * conversation's version only after its files are in the form the version names. Throws a
 * `StorageFileError`.
 */
export async function writeFormatVersion(params: {
  folder: string;
  version: FormatVersion;
}): Promise<void> {
  const { folder, version } = params;

  await writeJsonFile({ file: path.join(folder, FORMAT_FILE), value: { version } });
}

/** Refuses a version file over the cap before it is read; a file that is not there passes. */
async function assertSmall(file: string): Promise<void> {
  try {
    const { size } = await stat(file);

    if (size <= MAX_FORMAT_FILE_BYTES) return;
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return;
    throw new StorageFileError({ file, cause: caughtError });
  }

  throw new StorageFileError({
    file,
    cause: undefined,
    reason: `it is over ${String(MAX_FORMAT_FILE_BYTES)} bytes, so it is not a version file`,
  });
}
