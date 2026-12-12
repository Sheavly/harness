import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { now } from '@sheavly/core/clock/clock.helper';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { CENSUS_FORM_FILES } from './census-forms.fake.js';
import type { CensusForm } from './census-world.types.js';

/** Test-only: the id of the `n`th conversation of a test, a real id. */
export function censusId(n: number): ConversationId {
  return conversationIdSchema.parse(`00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`);
}

/**
 * Test-only: workspaces' conversation folders made in a temp folder, removed after each test. `place`
 * makes conversation `id` in the form `form`, as if it had been left at `ageMs` ago (an hour, so it
 * is not live, unless `ageMs` says otherwise).
 */
export function useCensusWorld() {
  const roots: string[] = [];

  afterEach(async () => {
    for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
  });

  const workspace = async (): Promise<string> => {
    const root = await mkdtemp(path.join(tmpdir(), 'format-census-'));

    roots.push(root);

    return root;
  };
  const place = async (params: {
    workspace: string;
    id: ConversationId;
    form: CensusForm;
    ageMs?: number;
  }): Promise<string> => {
    const { id, form, ageMs = 60 * 60 * 1000 } = params;
    const folder = path.join(params.workspace, 'conversations', id);

    await mkdir(folder, { recursive: true });

    for (const [name, text] of Object.entries(CENSUS_FORM_FILES[form](id))) {
      await mkdir(path.dirname(path.join(folder, name)), { recursive: true });
      await writeFile(path.join(folder, name), text);
    }

    if (form === 'linked-history') {
      await writeFile(path.join(params.workspace, 'elsewhere.jsonl'), '');
      await symlink(
        path.join(params.workspace, 'elsewhere.jsonl'),
        path.join(folder, 'history.jsonl'),
      );
    }

    await ageEverything({ folder, ageMs });

    return folder;
  };

  return { workspace, place };
}

/** Test-only: every file and folder under `folder` (and `folder`) given a modification time `ageMs` ago. */
async function ageEverything(params: { folder: string; ageMs: number }): Promise<void> {
  // `utimes` takes seconds.
  const when = (now() - params.ageMs) / 1000;
  const names = await readdir(params.folder, { recursive: true });

  for (const name of ['', ...names]) await utimes(path.join(params.folder, name), when, when);
}

/**
 * Test-only: a hash of every file and folder under `folder` (its name, modification time and bytes),
 * which a tool that only reads must leave as it was. Links are not followed.
 */
export async function hashOfTree(folder: string): Promise<string> {
  const hash = createHash('sha256');
  const names = (await readdir(folder, { recursive: true })).toSorted();

  for (const name of names) {
    const file = path.join(folder, name);
    const found = await lstat(file);

    hash.update(`${name}\0${String(found.mtimeMs)}\0`);
    if (found.isFile()) hash.update(await readFile(file));
    hash.update('\0');
  }

  return hash.digest('hex');
}
