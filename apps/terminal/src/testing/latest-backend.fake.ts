import { fakeServer } from '@sheavly/client/testing/fake-server.fake';
import type { ProfileId } from '@sheavly/protocol/profile/profile.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { workspaceRequestSchema } from '@sheavly/protocol/setup/setup.validator';
import type { StoredConversation } from '@sheavly/protocol/store/store.types';
import { storedConversationsQuerySchema } from '@sheavly/protocol/store/store.validator';
import { backendOver } from './remote-conversation.fake.js';
import { FAKE_CONVERSATION, fakeConversationDetails } from './workbook-run.fake.js';

const NOT_LIVE = { refuse: { status: 404, code: 'not_found', message: 'not running' } } as const;

/**
 * Test-only: a backend whose store lists `stored` as the real one does (the `workspace` and
 * `profile` filters are exact), whose folders run on `profile` unless bound otherwise, and where
 * only the conversations in `live` answer a get. `calls` says what it was asked.
 */
export function latestBackend(params: {
  stored: readonly StoredConversation[];
  profile?: ProfileId | undefined;
  live?: readonly ConversationId[];
}) {
  const { stored, profile, live = [] } = params;
  // A reopened conversation is live from then on, as on the real server.
  const running = new Set<string | undefined>(live);
  const server = fakeServer({
    queryWorkspaceProfile: ({ body }) => ({
      workspace: workspaceRequestSchema.parse(body).workspace,
      bound: false,
      ...(profile && { profile }),
    }),
    queryStoredConversations: ({ body }) => {
      const filters = storedConversationsQuerySchema.parse(body);

      return {
        conversations: stored.filter(
          (each) =>
            (filters.workspace === undefined || each.workspace === filters.workspace) &&
            (filters.profile === undefined || each.profile === filters.profile),
        ),
      };
    },
    getConversation: ({ params: route }) =>
      running.has(route.id) ? fakeConversationDetails('/work') : NOT_LIVE,
    reopenConversation: ({ params: route }) => {
      running.add(route.id);

      return { id: conversationIdSchema.parse(route.id) };
    },
    startConversation: () => ({ id: FAKE_CONVERSATION }),
    closeConversation: () => undefined,
  });

  return {
    backend: backendOver(server),
    calls: server.calls,
    names: () => server.calls.map(({ name }) => name),
  };
}
