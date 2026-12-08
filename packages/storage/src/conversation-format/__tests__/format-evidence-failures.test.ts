import type { Dirent } from 'node:fs';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { firstRecord } from '../../testing/open-store.fake.js';
import { notesRules } from '../../testing/format-steps.fake.js';
import { openFormatWorld } from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { StorageFileError } from '../../errors/storage.errors.js';
import { readFolderEntries } from '../../listing/listing.helper.js';
import { readFormatEvidence } from '../format-evidence.helper.js';

const temp = useTempFolder('format-evidence-');
const isRoot = process.getuid?.() === 0;

/** A lister that counts its calls and gives back nothing. */
function countingLister() {
  const folders: string[] = [];
  const readFolder = async (folder: string): Promise<Dirent[]> => {
    folders.push(folder);

    return [];
  };

  return { folders, readFolder };
}

async function historyLines(folder: string): Promise<string[]> {
  return (await readFile(path.join(folder, 'history.jsonl'), 'utf8')).split('\n').filter(Boolean);
}

describe('a conversation with no version file, when no rule places it', () => {
  it('lists no folder: the listing cannot change the answer', async () => {
    const { folders, readFolder } = countingLister();
    const world = await openFormatWorld({ root: temp.path(), steps: [], rules: [], readFolder });

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 0,
      steps: 0,
      current: true,
    });
    expect(folders).toEqual([]);
  });

  it('lists the folder when a rule needs the evidence', async () => {
    const { folders, readFolder } = countingLister();
    const world = await openFormatWorld({
      root: temp.path(),
      steps: [],
      rules: notesRules(),
      readFolder,
    });

    await world.runner.makeCurrent(world.id);

    expect(folders).toEqual([world.folder]);
  });

  it.each([
    ['no rule', []],
    ['a rule that needs the listing', notesRules()],
  ])('is not refused when its channels entry is a file, with %s', async (_name, rules) => {
    const world = await openFormatWorld({ root: temp.path(), steps: [], rules });

    await writeFile(path.join(world.folder, 'channels'), 'not a folder');
    await world.upgrading.history({ id: world.id }).append([firstRecord()]);

    expect(await historyLines(world.folder)).toHaveLength(1);
    expect(world.events).toEqual([]);
  });

  it.skipIf(isRoot)(
    'is not refused when its folder denies listing, and its history is appended to (not run as root)',
    async () => {
      const world = await openFormatWorld({ root: temp.path(), steps: [], rules: notesRules() });

      await writeFile(path.join(world.folder, 'history.jsonl'), '');
      await chmod(world.folder, 0o300);

      try {
        await world.upgrading.history({ id: world.id }).append([firstRecord()]);
      } finally {
        await chmod(world.folder, 0o700);
      }

      expect(await historyLines(world.folder)).toHaveLength(1);
    },
  );
});

describe('the evidence of a folder that cannot be listed', () => {
  it('holds nothing for that part, and still holds what could be listed', async () => {
    const folder = path.join(temp.path(), 'conversation');
    const readFolder = async (listed: string): Promise<Dirent[]> => {
      if (!listed.endsWith('channels')) return readFolderEntries(listed);

      throw new StorageFileError({ file: listed, cause: 'denied' });
    };

    await mkdir(path.join(folder, 'channels'), { recursive: true });
    await writeFile(path.join(folder, 'index.json'), '{}');

    expect([...(await readFormatEvidence({ folder, readFolder })).names].toSorted()).toEqual([
      'channels',
      'index.json',
    ]);
  });

  it('does not take for a listing failure what is not one', async () => {
    const readFolder = async (): Promise<Dirent[]> => Promise.reject(new TypeError('a bug'));

    await expect(readFormatEvidence({ folder: temp.path(), readFolder })).rejects.toThrow('a bug');
  });
});
