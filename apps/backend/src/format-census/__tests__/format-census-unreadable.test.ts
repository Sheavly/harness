import { execFile } from 'node:child_process';
import { chmod, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { censusId, hashOfTree, useCensusWorld } from '../../testing/census-world.fake.js';
import { runFormatCensus } from '../run-format-census.helper.js';
import { scanFormatCensus } from '../scan-format-census.helper.js';

const { workspace, place } = useCensusWorld();
const run = promisify(execFile);

/** A workspace of two good conversations and one that `spoil` turns into something the census must not read. */
async function withSpoiled(spoil: (folder: string) => Promise<void>) {
  const root = await workspace();

  await place({ workspace: root, id: censusId(1), form: 'current' });
  await place({ workspace: root, id: censusId(3), form: 'stream-only' });
  await spoil(await place({ workspace: root, id: censusId(2), form: 'current' }));

  return root;
}

/** The census finished, counted the others, and counted the spoiled one apart by `code`. */
async function expectCountedApart(params: { root: string; code: string }) {
  const { root, code } = params;
  const outcome = await runFormatCensus([root, '--json']);

  expect(outcome).toMatchObject({ exitCode: 0, stderr: '' });
  expect(JSON.parse(outcome.stdout)).toMatchObject({
    conversations: 2,
    unreadable: 1,
    unreadableCodes: [{ code, count: 1 }],
    unreadableIds: [censusId(2)],
  });
}

describe('a conversation folder the census cannot read as it is', () => {
  it('is counted apart when its agents folder is a file, and the others are counted', async () => {
    const root = await withSpoiled(async (folder) => {
      await writeFile(path.join(folder, 'agents'), 'not a folder');
    });

    await expectCountedApart({ root, code: 'NOT_DIRECTORY' });
  });

  it('is counted apart when a channel is a link, which is not followed', async () => {
    const root = await withSpoiled(async (folder) => {
      await symlink('/dev/zero', path.join(folder, 'channels', 'a1.jsonl'));
    });

    await expectCountedApart({ root, code: 'SYMLINK' });
  });

  it('is counted apart when its index is a link to something that never ends, without reading it', async () => {
    const root = await withSpoiled(async (folder) => {
      await rm(path.join(folder, 'index.json'));
      await symlink('/dev/zero', path.join(folder, 'index.json'));
    });

    await expectCountedApart({ root, code: 'SYMLINK' });
  });

  it('is counted apart when a link loops back on itself', async () => {
    const root = await withSpoiled(async (folder) => {
      await symlink(path.join(folder, 'loop'), path.join(folder, 'loop'));
    });

    await expectCountedApart({ root, code: 'SYMLINK' });
  });

  it('is counted apart when its stream is a pipe, which a read would wait on for ever', async () => {
    const root = await withSpoiled(async (folder) => {
      await run('mkfifo', [path.join(folder, 'stream.jsonl')]);
    });

    await expectCountedApart({ root, code: 'NOT_REGULAR' });
  });

  // Root can read a file that is `chmod 000`, so the test would pass for the wrong reason: skipped.
  it.skipIf(process.getuid?.() === 0)(
    'is counted apart, by the OS code, when its index cannot be read',
    async () => {
      const root = await withSpoiled(async (folder) => {
        await chmod(path.join(folder, 'index.json'), 0o000);
      });

      await expectCountedApart({ root, code: 'EACCES' });
    },
  );

  it('changes nothing, whichever of them it meets', async () => {
    const root = await withSpoiled(async (folder) => {
      await writeFile(path.join(folder, 'agents'), 'not a folder');
      await symlink(path.join(folder, 'loop'), path.join(folder, 'loop'));
    });
    const before = await hashOfTree(root);

    await scanFormatCensus(root);

    expect(await hashOfTree(root)).toBe(before);
  });
});

describe('a failure that ends the census', () => {
  // Root can list a folder that is `chmod 000`, so the test would pass for the wrong reason: skipped.
  it.skipIf(process.getuid?.() === 0)(
    'is one line with the error’s name and its OS code, and no path, with exit code 2',
    async () => {
      const root = await workspace();
      const conversations = path.join(root, 'conversations');

      await place({ workspace: root, id: censusId(1), form: 'current' });
      await chmod(conversations, 0o000);

      try {
        const outcome = await runFormatCensus([root]);

        expect(outcome).toMatchObject({ exitCode: 2, stdout: '' });
        expect(outcome.stderr).toContain('EACCES');
        expect(outcome.stderr).not.toContain(root);
        expect(outcome.stderr.trimEnd().split('\n')).toHaveLength(1);
      } finally {
        await chmod(conversations, 0o700);
      }
    },
  );
});

describe('a folder with no conversation folders in it', () => {
  it('exits 2 and says so, instead of counting nothing, when its conversations folder is a link', async () => {
    const root = await workspace();
    const elsewhere = await workspace();

    await place({ workspace: elsewhere, id: censusId(1), form: 'current' });
    await symlink(path.join(elsewhere, 'conversations'), path.join(root, 'conversations'));

    const outcome = await runFormatCensus([root]);

    expect(outcome).toMatchObject({ exitCode: 2, stdout: '' });
    expect(outcome.stderr).toContain('No conversation folders found under');
  });

  it('exits 2 for a home whose profiles folder is a link, and for a folder with none of the layouts', async () => {
    const home = await workspace();
    const elsewhere = await workspace();

    await mkdir(path.join(elsewhere, 'p1', 'workspaces', 'w1', 'conversations'), {
      recursive: true,
    });
    await symlink(elsewhere, path.join(home, 'profiles'));

    expect((await runFormatCensus([home])).exitCode).toBe(2);
    expect((await runFormatCensus([await workspace()])).exitCode).toBe(2);
  });

  it('is still 0 for a conversations folder that is there and has nothing in it', async () => {
    const root = await workspace();

    await mkdir(path.join(root, 'conversations'));

    expect(await runFormatCensus([root])).toMatchObject({ exitCode: 0, stderr: '' });
  });
});
