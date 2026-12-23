import { constants } from 'node:fs';
import { lstat, mkdir, mkdtemp, open, readdir, readlink, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  MAX_OWNER_FILE_BYTES,
  PROFILE_FOLDER_PREFIX,
  PROFILE_OWNER_FILE,
  PROFILE_PREFERENCES,
  SWEEP_TIMEOUT_MS,
} from './driver.constants.js';

/**
 * Runs the sweep for at most `ms` and never fails: an error of the sweep (also one that comes
 * after the wait ended) goes to `onProblem`, and a sweep that is slow is left to finish on its
 * own, since a launch must not wait on a courtesy to the temp folder.
 */
async function sweepWithin(params: {
  ms: number;
  root?: string;
  onProblem: (caughtError: unknown) => void;
}): Promise<void> {
  const sweeping = sweepStaleProfiles(params.root).then(
    () => undefined,
    (caughtError: unknown) => params.onProblem(caughtError),
  );
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, params.ms);
  });

  try {
    await Promise.race([sweeping, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A fresh, empty folder for one browser's profile: new for every run, readable by this user only
 * (`mkdtemp` makes it mode 0700), so nothing of an earlier run, and no cookie, survives into it.
 * It names this process in a file inside it, so a later run can tell the folder was left behind,
 * and the folders of earlier runs that were killed are swept first (see `sweepStaleProfiles`),
 * for at most `SWEEP_TIMEOUT_MS`, with every failure of the sweep reported to `onProblem`. `root`
 * and `prefix` are for tests: where to make the folder and what its name starts with.
 */
export async function makeProfileDir(
  params: { onProblem?: (caughtError: unknown) => void; root?: string; prefix?: string } = {},
): Promise<string> {
  const root = params.root ?? tmpdir();
  const prefix = params.prefix ?? PROFILE_FOLDER_PREFIX;

  await sweepWithin({
    ms: SWEEP_TIMEOUT_MS,
    root,
    onProblem: params.onProblem ?? (() => undefined),
  });

  const dir = await mkdtemp(path.join(root, prefix));

  await writeFile(path.join(dir, PROFILE_OWNER_FILE), `${process.pid}\n`, { mode: 0o600 });

  return dir;
}

/** Writes the preferences every browser starts with into a profile folder, before it starts. */
export async function prepareProfileDir(dir: string): Promise<void> {
  await mkdir(path.join(dir, 'Default'), { recursive: true });
  await writeFile(path.join(dir, 'Default', 'Preferences'), JSON.stringify(PROFILE_PREFERENCES), {
    mode: 0o600,
  });
}

/** Whether a process with this number exists. A process that cannot be asked about counts as alive. */
function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);

    return true;
  } catch (caughtError) {
    return (caughtError as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** The number written in a file, or null when it holds anything else. */
function pidIn(text: string): number | null {
  const pid = /^(\d{1,10})\s*$/u.exec(text)?.[1];

  return pid === undefined ? null : Number(pid);
}

/** Whether an error is the file system's (it names a `code` such as ENOENT or EACCES). */
function isFileSystemError(caughtError: unknown): boolean {
  return (
    caughtError instanceof Error && typeof (caughtError as NodeJS.ErrnoException).code === 'string'
  );
}

/** The process a browser named in its profile's lock (`host-pid`), or null when there is none. */
async function lockHolder(dir: string): Promise<number | null> {
  try {
    return pidIn((await readlink(path.join(dir, 'SingletonLock'))).split('-').pop() ?? '');
  } catch (caughtError) {
    // No lock, or one that is not a link: no browser names itself, which is not a failure.
    if (isFileSystemError(caughtError)) {
      return null;
    }

    throw caughtError;
  }
}

/**
 * The process named in a folder's owner file, or null when the file is not a plain small file with
 * a number in it. It is opened without following a link and without waiting (a FIFO of that name
 * would otherwise hold the open for ever), must be a regular file, and at most
 * `MAX_OWNER_FILE_BYTES` of it are read, so whatever is put in a temp folder costs one quick read.
 */
async function ownerOf(dir: string): Promise<number | null> {
  const flags = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
  let handle: Awaited<ReturnType<typeof open>>;

  try {
    handle = await open(path.join(dir, PROFILE_OWNER_FILE), flags);
  } catch (caughtError) {
    // Missing, a link (ELOOP) or unreadable: the folder is not one it is sure about.
    if (isFileSystemError(caughtError)) {
      return null;
    }

    throw caughtError;
  }

  try {
    if (!(await handle.stat()).isFile()) {
      return null;
    }

    const buffer = Buffer.alloc(MAX_OWNER_FILE_BYTES + 1);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);

    return bytesRead > MAX_OWNER_FILE_BYTES ? null : pidIn(buffer.toString('utf8', 0, bytesRead));
  } finally {
    await handle.close();
  }
}

/** Whether `dir` is a folder of ours, owned by this user, left behind by a process that is gone. */
async function isAbandoned(dir: string): Promise<boolean> {
  try {
    const info = await lstat(dir);

    if (!info.isDirectory() || (process.getuid && info.uid !== process.getuid())) {
      return false;
    }

    const owner = await ownerOf(dir);

    if (owner === null || isAlive(owner)) {
      return false;
    }

    // A browser may outlive the process that started it, and it may still be using its profile.
    const holder = await lockHolder(dir);

    return holder === null || !isAlive(holder);
  } catch (caughtError) {
    // A folder that is gone, or that this user cannot read, is one it is not sure about: left alone.
    if (isFileSystemError(caughtError)) {
      return false;
    }

    throw caughtError;
  }
}

/**
 * Removes the profile folders an earlier run left in `root` when it was killed before it could
 * remove them, and only those it is sure about: a folder of this name, a real folder, owned by this
 * user, that names the process that made it, which is gone, and whose browser (if its lock names
 * one) is gone too. A folder without that file, a link, another user's folder and a folder whose
 * owner may still be alive are left alone. Returns how many were removed.
 */
export async function sweepStaleProfiles(root: string = tmpdir()): Promise<number> {
  let removed = 0;

  for (const name of await readdir(root)) {
    const dir = path.join(root, name);

    if (name.startsWith(PROFILE_FOLDER_PREFIX) && (await isAbandoned(dir))) {
      await removeProfileDir(dir);
      removed += 1;
    }
  }

  return removed;
}

/** Removes a profile folder and everything the browser wrote in it. */
export function removeProfileDir(dir: string): Promise<void> {
  return rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
