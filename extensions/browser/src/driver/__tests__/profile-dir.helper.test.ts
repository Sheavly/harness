import { execFileSync } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROFILE_FOLDER_PREFIX,
  PROFILE_OWNER_FILE,
  PROFILE_PREFERENCES,
} from '../driver.constants.js';
import {
  makeProfileDir,
  prepareProfileDir,
  removeProfileDir,
  sweepStaleProfiles,
} from '../profile-dir.helper.js';

/** The number of a process that has ended: it asked for its own and exited. */
function endedProcess(): number {
  return Number(
    execFileSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
      encoding: 'utf8',
    }),
  );
}

/** Whether something is at `target`; a link counts as it leads somewhere. */
async function exists(target: string): Promise<boolean> {
  try {
    await access(target);

    return true;
  } catch (caughtError) {
    if ((caughtError as NodeJS.ErrnoException).code === 'ENOENT') {
      return false;
    }

    throw caughtError;
  }
}

describe('the folder of a browser profile', () => {
  it('is new, private to this user, and names the process that made it', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'sheavly-test-root-'));
    const dir = await makeProfileDir({ root });

    try {
      expect(path.basename(dir).startsWith(PROFILE_FOLDER_PREFIX)).toBe(true);
      expect((await stat(dir)).mode & 0o077).toBe(0);
      expect(await readFile(path.join(dir, PROFILE_OWNER_FILE), 'utf8')).toBe(`${process.pid}\n`);
    } finally {
      await removeProfileDir(dir);
      await rm(root, { recursive: true, force: true });
    }

    expect(await exists(dir)).toBe(false);
  });

  it('is not swept away by the start of another browser of the same process: its owner is alive', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'sheavly-test-root-'));
    const first = await makeProfileDir({ root });

    try {
      const second = await makeProfileDir({ root });

      expect(await sweepStaleProfiles(root)).toBe(0);
      expect(await exists(first)).toBe(true);
      expect(await exists(second)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('is made even when a folder of an earlier run holds a FIFO as its owner file', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'sheavly-test-root-'));
    const hostile = path.join(root, `${PROFILE_FOLDER_PREFIX}fifo`);

    try {
      await mkdir(hostile);
      execFileSync('mkfifo', [path.join(hostile, PROFILE_OWNER_FILE)]);

      const started = performance.now();
      const dir = await makeProfileDir({ root });

      expect(performance.now() - started).toBeLessThan(2500);
      expect(await exists(dir)).toBe(true);
      // A folder it cannot judge is left, not removed.
      expect(await exists(hostile)).toBe(true);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('is given the preferences every browser starts with, WebRTC and downloads among them', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sheavly-test-prefs-'));

    try {
      await prepareProfileDir(dir);

      const written: unknown = JSON.parse(
        await readFile(path.join(dir, 'Default', 'Preferences'), 'utf8'),
      );

      expect(written).toEqual(PROFILE_PREFERENCES);
      expect(written).toMatchObject({
        webrtc: { ip_handling_policy: 'disable_non_proxied_udp', nonproxied_udp_enabled: false },
      });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('the sweep of profile folders left by a killed run', () => {
  let root: string;
  const folder = async (name: string, owner: string | null) => {
    const dir = path.join(root, name);

    await mkdir(path.join(dir, 'Default'), { recursive: true });

    if (owner !== null) {
      await writeFile(path.join(dir, PROFILE_OWNER_FILE), owner);
    }

    return dir;
  };

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'sweep-test-'));
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it('removes a folder whose owner has ended, with everything in it', async () => {
    const dir = await folder(`${PROFILE_FOLDER_PREFIX}dead`, `${endedProcess()}\n`);

    await writeFile(path.join(dir, 'Default', 'Cookies'), 'left behind');

    expect(await sweepStaleProfiles(root)).toBe(1);
    expect(await exists(dir)).toBe(false);
  });

  it('keeps the folder of a process that is alive, this one included', async () => {
    const mine = await folder(`${PROFILE_FOLDER_PREFIX}mine`, `${process.pid}\n`);
    const parent = await folder(`${PROFILE_FOLDER_PREFIX}parent`, `${process.ppid}\n`);

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(mine)).toBe(true);
    expect(await exists(parent)).toBe(true);
  });

  it.each([
    ['has no owner file', null],
    ['has an owner file that holds no number', 'not a pid'],
    ['has an owner file with more than a number', `${endedProcess()} and more`],
    ['has an empty owner file', ''],
  ])('keeps a folder that %s: it cannot be told from one in use', async (_why, owner) => {
    const dir = await folder(`${PROFILE_FOLDER_PREFIX}unsure`, owner);

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(dir)).toBe(true);
  });

  it('keeps a folder whose owner ended but whose browser still runs, named in its lock', async () => {
    const dir = await folder(`${PROFILE_FOLDER_PREFIX}orphan`, `${endedProcess()}\n`);

    await symlink(`some-host-${process.pid}`, path.join(dir, 'SingletonLock'));

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(dir)).toBe(true);
  });

  it('removes a folder whose lock names a browser that has ended too', async () => {
    const dir = await folder(`${PROFILE_FOLDER_PREFIX}both-dead`, `${endedProcess()}\n`);

    await symlink(`some-host-${endedProcess()}`, path.join(dir, 'SingletonLock'));

    expect(await sweepStaleProfiles(root)).toBe(1);
    expect(await exists(dir)).toBe(false);
  });

  it('keeps a folder of another user, even one whose owner has ended', async () => {
    const dir = await folder(`${PROFILE_FOLDER_PREFIX}theirs`, `${endedProcess()}\n`);

    vi.spyOn(process, 'getuid').mockReturnValue((process.getuid?.() ?? 0) + 1);

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(dir)).toBe(true);
  });

  it('never follows a link: the folder it points at is left, and so is the link', async () => {
    const target = await folder('not-ours-at-all', `${endedProcess()}\n`);
    const link = path.join(root, `${PROFILE_FOLDER_PREFIX}link`);

    await symlink(target, link);

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(link)).toBe(true);
    expect(await exists(target)).toBe(true);
    expect(await exists(path.join(target, PROFILE_OWNER_FILE))).toBe(true);
  });

  it('keeps a folder whose owner file is a FIFO, and does not wait for a writer', async () => {
    const dir = await folder(`${PROFILE_FOLDER_PREFIX}fifo`, null);

    execFileSync('mkfifo', [path.join(dir, PROFILE_OWNER_FILE)]);

    const started = performance.now();

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(await exists(dir)).toBe(true);
  });

  it('keeps a folder whose owner file is a link, even one to a file that names a dead process', async () => {
    const dir = await folder(`${PROFILE_FOLDER_PREFIX}linked-owner`, null);
    const elsewhere = path.join(root, 'elsewhere.pid');

    await writeFile(elsewhere, `${endedProcess()}\n`);
    await symlink(elsewhere, path.join(dir, PROFILE_OWNER_FILE));

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(dir)).toBe(true);
  });

  it('keeps a folder whose owner file is larger than a process number can be', async () => {
    const dir = await folder(
      `${PROFILE_FOLDER_PREFIX}big-owner`,
      `${endedProcess()}\n${' '.repeat(100)}`,
    );

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(dir)).toBe(true);
  });

  it('leaves everything that is not a profile folder of ours', async () => {
    const other = await folder('other-program-profile', `${endedProcess()}\n`);
    const file = path.join(root, `${PROFILE_FOLDER_PREFIX}a-file`);

    await writeFile(file, `${endedProcess()}\n`);

    expect(await sweepStaleProfiles(root)).toBe(0);
    expect(await exists(other)).toBe(true);
    expect(await exists(file)).toBe(true);
  });
});
