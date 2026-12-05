import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach } from 'vitest';
import { nativeConversation } from '@sheavly/host/testing/restore-world.fake';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';

/**
 * Test-only: folders made for a test of the comparison tool, removed after each test. `keptOnDisk`
 * is a conversation the real runtime ran, kept in real files in one of them (closed, unless it
 * `crashed`): the folder, and the conversation's id.
 */
export function useCopyFolders() {
  const folders: string[] = [];

  afterEach(async () => {
    for (const folder of folders.splice(0)) await rm(folder, { recursive: true, force: true });
  });

  const tempFolder = async (): Promise<string> => {
    const folder = await mkdtemp(path.join(tmpdir(), 'compare-restores-'));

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

    return { workspace, id: world.id };
  };

  return { tempFolder, keptOnDisk };
}
