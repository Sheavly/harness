import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { recordedLegacyStream } from '@sheavly/host/testing/legacy-stream-recording.fake';
import { nativeConversation } from '@sheavly/host/testing/restore-world.fake';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';

/**
 * Test-only: folders made for a test, removed after each test. `keptOnDisk` is a conversation the
 * real runtime ran, kept in real files in one of them (closed, unless it `crashed`), with the
 * stream an earlier release would have left beside its channels: the folder, and the
 * conversation's id.
 */
export function useCopyFolders() {
  const folders: string[] = [];

  afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
  });

  const tempFolder = async (): Promise<string> => {
    const folder = await mkdtemp(path.join(tmpdir(), 'kept-on-disk-'));

    folders.push(folder);

    return folder;
  };
  const keptOnDisk = async (
    params: { crashed?: boolean } = {},
  ): Promise<{ workspace: string; id: ConversationId }> => {
    const workspace = await tempFolder();
    const store = new FileConversationStore({ folder: workspace, onProblem: () => undefined });
    const world = await nativeConversation({ ...params, store });

    if (!params.crashed) await world.conversations.close(world.id);

    // Nothing writes a stream now: the one an earlier release would have left is what the run told.
    const lines = recordedLegacyStream({ store, id: world.id }).map((entry) =>
      JSON.stringify(entry),
    );

    await writeFile(
      path.join(workspace, 'conversations', world.id, 'stream.jsonl'),
      `${lines.join('\n')}\n`,
      { mode: 0o600 },
    );

    return { workspace, id: world.id };
  };

  return { keptOnDisk };
}
