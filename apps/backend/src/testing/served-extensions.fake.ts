import { afterEach } from 'vitest';
import { createClient } from '@sheavly/client/client/client.helper';
import type { Extension } from '@sheavly/extension/extension/extension.types';
import { Conversations } from '@sheavly/host/conversations/conversations.service';
import { twoModelRun } from '@sheavly/host/testing/run.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { harnessConversation } from '../harness/conversation.helper.js';
import { testApiWith } from './api.fake.js';
import { collectingLogs } from './logs.fake.js';
import { useOpenedServers } from './opened-servers.fake.js';
import { openBackendRun } from './backend-run.fake.js';
import { TEST_TOKEN } from './testing.constants.js';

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
      /** The app's `onExtensionProblem`: where an extension's failure the run goes on without is told. */
      onProblem?: ((error: unknown) => void) | undefined;
    }) => {
      const { extensions, kept = false, onProblem } = params;
      const { logs, entries } = collectingLogs();
      // A kept conversation has the channels a UI follows (the views channel among them); one
      // that is not has none.
      const store = kept ? new MemoryConversationStore() : undefined;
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

      return { client, url, api, id, entries, conversations, store };
    },
  };
}
