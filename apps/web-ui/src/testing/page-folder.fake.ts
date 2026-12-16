import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

/**
 * A temporary folder holding a built page and, beside it, a file outside the page that no request
 * may ever reach. `files` maps a path inside the page to its text; `links` maps a path inside the
 * page to what a symbolic link there points at (a path relative to the temporary folder, so
 * `outside/secret.txt` is the file the page must not give out). Tests only.
 */
export async function makePageFolder(params: {
  files: Record<string, string>;
  links?: Record<string, string>;
}): Promise<{ root: string; clientDir: string; secret: string; remove: () => Promise<void> }> {
  const { files, links = {} } = params;
  const root = await mkdtemp(path.join(tmpdir(), 'web-ui-page-'));
  const clientDir = path.join(root, 'client');
  const secret = 'SECRET-OUTSIDE-THE-PAGE';

  await mkdir(path.join(root, 'outside'));
  await writeFile(path.join(root, 'outside', 'secret.txt'), secret);
  await mkdir(clientDir);

  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(clientDir, name)), { recursive: true });
    await writeFile(path.join(clientDir, name), text);
  }

  for (const [name, target] of Object.entries(links)) {
    await mkdir(path.dirname(path.join(clientDir, name)), { recursive: true });
    await symlink(path.join(root, target), path.join(clientDir, name));
  }

  return { root, clientDir, secret, remove: () => rm(root, { recursive: true, force: true }) };
}
