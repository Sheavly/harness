import path from 'node:path';
import { afterEach } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';
import type { Extension } from '@sheavly/extension/extension/extension.types';
import { Conversations } from '@sheavly/host/conversations/conversations.service';
import { twoModelRun } from '@sheavly/host/testing/run.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { harnessConversation } from '../harness/conversation.helper.js';
import { testApiWith } from './api.fake.js';
import { collectingLogs } from './logs.fake.js';
import { useOpenedServers } from './opened-servers.fake.js';
import { openBackendRun } from './backend-run.fake.js';
import { TEST_TOKEN } from './testing.constants.js';

/** The store a served conversation is kept in: real files, memory, or none (it keeps no channels). */
function storeOf(params: { kept: boolean; files: boolean; root: string }) {
  if (params.files) {
    return new FileConversationStore({ folder: params.root, onProblem: () => undefined });
  }

  return params.kept ? new MemoryConversationStore() : undefined;
}

/**
 * Test-only: the backend's HTTP API served on a real port over conversations built the backend's
 * way (`createBackendHarness`, then `harnessConversation`) with `extensions` added as an embedding
 * app adds them, and a real `@sheavly/client` over it. Call it at the top of a test file; each
 * call to the function it returns starts a server, a conversation (`id`; `client.call(
 * 'startConversation')` makes more, each activating the extensions again) and the entries it
 * logged. Servers, conversations and the temporary workspace are removed after each test.
 */
export function useServedExtensions() {
  const servers = useOpenedServers();
  const folders = useTempFolders({ prefix: 'served-extensions-', names: ['app'] });
  const opened: Conversations[] = [];

  afterEach(async () => {
    await Promise.all(opened.splice(0).map(async (conversations) => conversations.closeAll()));
  });

  return {
    /** The temporary folder a test may keep a `sheavly.json` in, beside the workspace. */
    folder: () => folders.base,
    serve: async (params: {
      extensions: Extension[];
      kept?: boolean;
      /** Keep the conversation in real files, in a folder of its own that `root` names, not in memory. */
      files?: boolean;
      /** The app's `onExtensionProblem`: where an extension's failure the run goes on without is told. */
      onProblem?: ((error: unknown) => void) | undefined;
    }) => {
      const { extensions, kept = false, files = false, onProblem } = params;
      const { logs, entries } = collectingLogs();
      const root = path.join(folders.base, 'kept');
      // A kept conversation has the channels a UI follows (the views channel among them); one
      // that is not has none.
      const store = storeOf({ kept, files, root });
      const conversations = new Conversations({
        ...(store && { store }),
        create: async ({ id, messages, storage }) =>
          harnessConversation({
            harness: await openBackendRun({
              base: folders.app,
              extensions,
              ...(onProblem && { onExtensionProblem: onProblem }),
              ...(storage && { channels: storage.channels, attachmentStore: storage.attachments }),
            }),
            messages,
            storage,
            logger: logs.conversation(id),
            run: twoModelRun(),
          }),
      });

      opened.push(conversations);

      const api = testApiWith({ scripts: {}, conversations, logs });
      const url = await servers.listen(api.app.fetch);
      const client = createClient({ url, token: TEST_TOKEN });
      const { id } = await client.call('startConversation', { body: {} });

      // `tree` is the whole temporary folder of the test: the kept conversations, the workspace
      // (`app`) and the home a backend writes under, for a test that scans every file.
      return { client, url, api, id, entries, conversations, store, root, tree: folders.base };
    },
  };
}
