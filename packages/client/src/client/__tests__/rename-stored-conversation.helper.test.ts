import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';
import type { FakeRefusal } from '../../testing/testing.types.js';

const ID = conversationIdSchema.parse('3b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a99');
const refusing = (refuse: FakeRefusal['refuse']) =>
  fakeServer({ renameStoredConversation: () => ({ refuse }) });

describe('the typed call renameStoredConversation', () => {
  it('sends PUT /stored-conversations/{id}/title with the title and answers nothing on 204', async () => {
    const server = fakeServer({ renameStoredConversation: () => undefined });

    await expect(
      clientOn(server).send('renameStoredConversation', { id: ID, body: { title: 'My name' } }),
    ).resolves.toBeUndefined();

    expect(server.calls).toEqual([
      {
        name: 'renameStoredConversation',
        call: { params: { id: ID }, body: { title: 'My name' } },
      },
    ]);
  });

  it.each<FakeRefusal['refuse']>([
    {
      status: 409,
      code: 'conversation_live',
      message: 'rename it through PUT /conversations/{id}/title',
    },
    { status: 404, code: 'not_found', message: 'not_found' },
    { status: 400, code: 'bad_request', message: 'A title must be one line of plain text' },
  ])('surfaces a $status $code as a typed refusal', async (refuse) => {
    await expect(
      clientOn(refusing(refuse)).send('renameStoredConversation', {
        id: ID,
        body: { title: 'x' },
      }),
    ).rejects.toMatchObject({ name: 'RefusedError', ...refuse });
  });
});
