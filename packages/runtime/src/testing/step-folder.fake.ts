import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

/** The folder of the format step `name`, in the runtime's source. */
const stepFolder = (name: string): string =>
  path.join(import.meta.dirname, '../format-steps', name);

/** The files of a step: its folder's, but for its tests, in a fixed order. */
async function stepFiles(folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });

  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
    .filter((name) => !name.split(path.sep).includes('__tests__'))
    .toSorted();
}

/**
 * Test-only: a hash of every file of step folder `name` (its path and bytes, in a fixed order, its
 * `__tests__` left out), to pin the step: a change to any file of it changes the hash.
 */
export async function hashOfStep(name: string): Promise<string> {
  const folder = stepFolder(name);
  const hash = createHash('sha256');

  for (const file of await stepFiles(folder)) {
    hash.update(`${file}\0`);
    hash.update(await readFile(path.join(folder, file)));
    hash.update('\0');
  }

  return hash.digest('hex');
}

/** Test-only: every import and export specifier of every file of step folder `name`, with its file. */
export async function specifiersOfStep(name: string): Promise<{ file: string; from: string }[]> {
  const folder = stepFolder(name);
  const found: { file: string; from: string }[] = [];

  for (const file of await stepFiles(folder)) {
    const text = await readFile(path.join(folder, file), 'utf8');

    for (const match of text.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)) {
      const [, from] = match;

      if (from) found.push({ file, from });
    }
  }

  return found;
}
