import { readdir, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConversationsError } from '@sheavly/host/errors/conversations.errors';
import { isInside } from '@sheavly/workspace/workspace/workspace.utils';

const isMissing = (caughtError: unknown) =>
  caughtError instanceof Error && 'code' in caughtError && caughtError.code === 'ENOENT';

/** `folder` as it really is: through links, or as given when nothing is there to resolve. */
async function resolvedFolder(folder: string): Promise<string> {
  try {
    return await realpath(folder);
  } catch (caughtError) {
    // A folder that does not exist cannot be the user's: its own path says all there is to say.
    if (isMissing(caughtError)) return path.resolve(folder);

    throw caughtError;
  }
}

/** The folders that are a user's own and must never be read: `~/.sheavly` and `SHEAVLY_HOME`. */
async function protectedFolders(env: NodeJS.ProcessEnv): Promise<string[]> {
  const home = env.SHEAVLY_HOME;

  return Promise.all(
    [path.join(os.homedir(), '.sheavly'), ...(home ? [home] : [])].map(resolvedFolder),
  );
}

const refused = (message: string) => new ConversationsError({ reason: 'bad_request', message });

/**
 * Refuses a copy that holds a symbolic link anywhere: `cp -r` copies a link as a link, and the file
 * store follows it, so a link inside the copy (a conversation's folder, a channel's file) would read
 * what it points at, which may be a real conversation. A folder that is not there holds none.
 */
async function refuseLinks(workspace: string): Promise<void> {
  let entries;

  try {
    entries = await readdir(workspace, { recursive: true, withFileTypes: true });
  } catch (caughtError) {
    if (isMissing(caughtError)) return;

    throw caughtError;
  }

  // The folder holds no link of its own: it was resolved, and its entries are checked here.
  if (entries.some((entry) => entry.isSymbolicLink())) {
    throw refused('Refusing a copy that holds a symbolic link: copy the files, not the links');
  }
}

/**
 * The folder `workspace` really is, once it is known to be a copy: not under the user's `~/.sheavly`
 * or `SHEAVLY_HOME` (where real conversations live), and holding no symbolic link that could lead
 * back into them. Throws `bad_request` with a fixed message otherwise: it names neither a path nor
 * anything stored.
 */
export async function confinedCopy(params: {
  workspace: string;
  env: NodeJS.ProcessEnv;
}): Promise<string> {
  const workspace = await resolvedFolder(path.resolve(params.workspace));

  for (const folder of await protectedFolders(params.env)) {
    if (isInside({ folder, target: workspace })) {
      throw refused('Refusing to read a folder under the user’s Sheavly home: compare a copy');
    }
  }

  await refuseLinks(workspace);

  return workspace;
}
