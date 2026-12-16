import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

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
async function hashOfStep(name: string): Promise<string> {
  const folder = stepFolder(name);
  const hash = createHash('sha256');

  for (const file of await stepFiles(folder)) {
    hash.update(`${file}\0`);
    hash.update(await readFile(path.join(folder, file)));
    hash.update('\0');
  }

  return hash.digest('hex');
}

/**
 * Test-only: registers the pins every step folder has. The content hash is the one that was
 * committed: a change to a file of the folder fails it, and the author then reads the step's header
 * (freeze on demand) and decides: a copy of what the step reads or writes goes into the folder
 * before the live code moves on, and this hash and the golden output are updated together with a
 * reason; the hash does not cover the live code the step wraps, whose output the golden pins. The
 * folder imports no current schema (a validator or legacy-stream module of another folder), and
 * reaches only the `live` runtime files outside it.
 */
export function describeStepFolderPin(params: {
  step: string;
  hash: string;
  live: readonly string[];
  /**
   * The protocol validators the step's frozen schemas are still built from: the building blocks of
   * the stream's entries (an event, a session, a task, a queue line), not yet copied into the
   * folder. The list is exact: a validator imported that is not named fails, and so does a name
   * that is no longer imported.
   */
  schemas?: readonly string[];
}): void {
  const { step, hash, live, schemas = [] } = params;

  describe(`the ${step} step folder`, () => {
    it('is the content that was committed', async () => {
      expect(await hashOfStep(step)).toBe(hash);
    });

    it('imports no current schema but the ones it names: no validator of another folder', async () => {
      const found = (await specifiersOfStep(step))
        .map(({ from }) => from)
        .filter((from) => !from.startsWith('./') && /\.validator(\.js)?$/.test(from));

      expect(new Set(found.filter((from) => !from.startsWith('../')))).toEqual(new Set(schemas));
      expect(found.filter((from) => from.startsWith('../'))).toEqual([]);
    });

    it('imports only the live code it wraps, and nothing else of the runtime', async () => {
      const reached = (await specifiersOfStep(step))
        .map(({ from }) => from)
        .filter((from) => from.startsWith('../'));

      expect(new Set(reached)).toEqual(new Set(live));
    });
  });
}

/** Test-only: every import and export specifier of every file of step folder `name`, with its file. */
async function specifiersOfStep(name: string): Promise<{ file: string; from: string }[]> {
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
