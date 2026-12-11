import type * as Fs from 'node:fs/promises';
import { mkdir, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { refusalOf } from '../../testing/format-world.fake.js';
import { MAIN_HISTORY } from '../../testing/history-world.constants.js';
import {
  expectMainHistory,
  fixtureText,
  openHistoryWorld,
  textIn,
} from '../../testing/history-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

/** The error code the next hard link fails with; none (the empty string) is a file system that links. */
const linking = vi.hoisted(() => ({ code: '' }));

// Every file system call is the real one but `link`, which fails the way a file system that cannot
// link does (FAT, a network or bind mount, another device).
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof Fs>();

  return {
    ...actual,
    link: async (from: string, to: string) => {
      if (linking.code !== '') {
        throw Object.assign(new Error('link failed'), { code: linking.code });
      }

      return actual.link(from, to);
    },
  };
});

const temp = useTempFolder('history-notice-shapes-backup-');
const BACKUP = `${MAIN_HISTORY}.before-5`;

beforeEach(() => {
  linking.code = '';
});

/** The names left in the conversation's folder that a rewrite makes on the way. */
async function temporaries(folder: string): Promise<string[]> {
  return (await readdir(folder)).filter((name) => /\.(replace|copy)$/.test(name));
}

describe('the backup of a history the step rewrites', () => {
  it('is a second name of the same file when the file system links: no copy is made', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const original = (await stat(path.join(world.folder, MAIN_HISTORY))).ino;

    await world.runner.makeCurrent(world.id);

    expect((await stat(path.join(world.folder, BACKUP))).ino).toBe(original);
    expect(await textIn({ folder: world.folder, name: BACKUP })).toBe(
      await fixtureText(MAIN_HISTORY),
    );
  });

  it.each(['EPERM', 'EXDEV', 'ENOTSUP', 'ENOSYS'])(
    'is a copy of the original when the file system cannot link (%s): the history is converted and nothing is refused',
    async (code) => {
      linking.code = code;

      const world = await openHistoryWorld({ root: temp.path() });
      const original = (await stat(path.join(world.folder, MAIN_HISTORY))).ino;

      expect(await world.runner.makeCurrent(world.id)).toMatchObject({ to: 5, current: true });
      await expectMainHistory({ folder: world.folder, form: 'new' });
      expect(await textIn({ folder: world.folder, name: BACKUP })).toBe(
        await fixtureText(MAIN_HISTORY),
      );
      expect((await stat(path.join(world.folder, BACKUP))).ino).not.toBe(original);
      expect(await temporaries(world.folder)).toEqual([]);
      expect(await readFormatVersion({ folder: world.folder })).toBe(5);
    },
  );

  it('is not a copy when the link fails for another reason: the conversation is refused with the history as it was', async () => {
    linking.code = 'EACCES';

    const world = await openHistoryWorld({ root: temp.path() });

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    await expectMainHistory({ folder: world.folder, form: 'old' });
    expect(await temporaries(world.folder)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
  });

  it('refuses the conversation when the copy fails too: the history is as it was and no temporary file is left', async () => {
    linking.code = 'EXDEV';

    const world = await openHistoryWorld({ root: temp.path() });
    const blocker = path.join(world.folder, `${BACKUP}.copy`);

    await mkdir(blocker);

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    await expectMainHistory({ folder: world.folder, form: 'old' });
    // Only the folder that blocked the copy is left: no `.replace`, and no copy written beside it.
    expect(await temporaries(world.folder)).toEqual([path.basename(blocker)]);
    expect(await readFormatVersion({ folder: world.folder })).toBe(4);
  });
});
