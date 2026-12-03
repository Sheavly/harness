import path from 'node:path';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { WorkingRoots } from '@sheavly/workspace/working-root/working-roots.service';
import type { Workspace } from '@sheavly/workspace/workspace/workspace.service';
import { openRegularFile } from './file-effects.helper.js';
import { runFileTool } from './file-tool.helper.js';
import { resolveReadable } from './files.helper.js';
import { currentRoot } from './working-root.helper.js';

/**
 * The bytes of ONE file the agent may read, for a tool that hands a file on (`attach_file`): the
 * path resolves exactly as `read_file`'s does (relative to the working root, inside the workspace,
 * its scratch folder or a sibling worktree; never a `.env` file, never inside `.git`, no symlink
 * out), it is opened without following a link and must be a regular file, and it may hold at most
 * `maxBytes`, judged from the open file and again from what is read, so a file that grows while it
 * is read cannot fill memory. Failures are the file tools' own `ToolCallError`s, which name the
 * path the model gave and never the file's content or a host path. The returned `name` is the last
 * segment of the requested path, even through a link. A hard link to a protected file is not
 * detected, as in `read_file`. Rejects with the abort reason
 * when `signal` aborts.
 */
export async function importConfinedFile(params: {
  workspace: Workspace;
  workingRoots: WorkingRoots | undefined;
  path: string;
  maxBytes: number;
  signal: AbortSignal;
}): Promise<{ name: string; bytes: Uint8Array }> {
  const { workspace, workingRoots, path: requested, maxBytes, signal } = params;

  return runFileTool({
    requested,
    signal,
    run: async () => {
      const root = await currentRoot(workingRoots);
      const real = await resolveReadable({ workspace, requested, root });
      const handle = await openRegularFile({ file: real, requested });

      try {
        const { size } = await handle.stat();

        if (size > maxBytes) throw tooLarge({ requested, maxBytes });

        const bytes = await readAtMost({ handle, maxBytes, signal });

        if (bytes.byteLength > maxBytes) throw tooLarge({ requested, maxBytes });

        // The name the model asked for, never the target's: a link `a.png` to `notes-private.txt`
        // must not show the target's name or disagree with the type guessed from `a.png`.
        return { name: path.basename(requested), bytes };
      } finally {
        await handle.close();
      }
    },
  });
}

/** Up to `maxBytes + 1` bytes from the start, so a file that is longer shows as longer. */
async function readAtMost(params: {
  handle: Awaited<ReturnType<typeof openRegularFile>>;
  maxBytes: number;
  signal: AbortSignal;
}): Promise<Uint8Array> {
  const { handle, maxBytes, signal } = params;
  const chunks: Buffer[] = [];

  for await (const chunk of handle.createReadStream({ start: 0, end: maxBytes, signal })) {
    chunks.push(chunk as Buffer);
  }

  return Buffer.concat(chunks);
}

function tooLarge(params: { requested: string; maxBytes: number }): ToolCallError {
  return new ToolCallError({
    reason: 'invalid_input',
    message: `${params.requested} is larger than the ${params.maxBytes} bytes a file may hold to be attached.`,
  });
}
