import { describe, expect, it } from 'vitest';
import { ExtensionActions } from '@sheavly/extension/action/extension-actions.service';
import { ExtensionActionError } from '@sheavly/extension/errors/action.errors';
import { fakeAction } from '@sheavly/extension/testing/extension.fake';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { ConversationsError } from '../../errors/conversations.errors.js';
import { say, scriptedConversations } from '../../testing/conversations.fake.js';
import { callConversationAction } from '../action.helper.js';

const notes = new ExtensionActions({
  actions: [{ ...fakeAction({ name: 'echo' }), extension: 'notes' }],
  active: ['notes'],
});

/** A started conversation whose extensions serve `notes`' actions (or none), and a call to it. */
async function started(actions?: ExtensionActions) {
  const { conversations } = scriptedConversations({ replies: [say('ok')], actions });
  const id = await conversations.start();

  return {
    conversations,
    id,
    call: (params: { action: string; body: unknown; signal?: AbortSignal }) =>
      callConversationAction({ live: conversations.get(id), extension: 'notes', ...params }),
  };
}

describe('callConversationAction', () => {
  it('calls the action of the conversation’s extension with the body and answers its JSON', async () => {
    const { call } = await started(notes);

    await expect(call({ action: 'echo', body: { text: 'hi' } })).resolves.toEqual({
      echoed: 'hi',
    });
  });

  it('hands the caller’s signal to the call, which stops when it aborts', async () => {
    const { call } = await started(notes);

    await expect(
      call({ action: 'echo', body: { text: 'hi' }, signal: AbortSignal.abort() }),
    ).rejects.toMatchObject({ name: 'ExtensionActionError', reason: 'aborted' });
  });

  it('refuses what the action refuses as an ExtensionActionError, for the transport to map', async () => {
    const { call } = await started(notes);

    await expect(call({ action: 'echo', body: { text: 1 } })).rejects.toBeInstanceOf(
      ExtensionActionError,
    );
    await expect(call({ action: 'nope', body: {} })).rejects.toMatchObject({
      reason: 'unknown_action',
    });
  });

  it('is not_found for a conversation built with no actions', async () => {
    const { call } = await started();

    await expect(call({ action: 'echo', body: {} })).rejects.toSatisfy(
      (error) => error instanceof ConversationsError && error.reason === 'not_found',
    );
  });

  it('is not_found for a conversation that is not live, which `get` refuses first', async () => {
    const { conversations } = await started(notes);
    const gone = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');

    expect(() => conversations.get(gone)).toThrow(ConversationsError);
  });
});
