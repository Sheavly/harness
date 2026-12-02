import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { fakeServer } from '../../testing/fake-server.fake.js';
import { createClient } from '../client.helper.js';

const ID = conversationIdSchema.parse('3b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a99');

const clientOn = (server: ReturnType<typeof fakeServer>) =>
  createClient({
    url: 'http://server.test',
    token: 'secret-token-0123456789',
    fetch: server.fetch,
  });

describe('the typed call deleteStoredConversation', () => {
  it('sends DELETE /stored-conversations/{id} and answers nothing on 204', async () => {
    const server = fakeServer({ deleteStoredConversation: () => undefined });

    await expect(
      clientOn(server).send('deleteStoredConversation', { id: ID }),
    ).resolves.toBeUndefined();

    expect(server.calls).toEqual([
      { name: 'deleteStoredConversation', call: { params: { id: ID }, body: undefined } },
    ]);
  });

  it('surfaces a live conversation and an unknown one as typed refusals', async () => {
    const live = fakeServer({
      deleteStoredConversation: () => ({
        refuse: { status: 409, code: 'conversation_live', message: 'close it first' },
      }),
    });
    const unknown = fakeServer({
      deleteStoredConversation: () => ({ refuse: { status: 404, code: 'not_found' } }),
    });

    await expect(clientOn(live).send('deleteStoredConversation', { id: ID })).rejects.toMatchObject(
      { name: 'RefusedError', status: 409, code: 'conversation_live', message: 'close it first' },
    );
    await expect(
      clientOn(unknown).send('deleteStoredConversation', { id: ID }),
    ).rejects.toMatchObject({ name: 'RefusedError', status: 404, code: 'not_found' });
  });
});
