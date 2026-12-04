import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { createClient } from '../../client/client.helper.js';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';
import type { FakeRefusal } from '../../testing/testing.types.js';

const ID = conversationIdSchema.parse('3b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a99');

/** A server whose one action answers `answer`, and the client that calls it. */
function served(answer: unknown = { added: 2 }) {
  const server = fakeServer({ callExtensionAction: () => answer as never });

  return { server, notes: clientOn(server).extension({ id: ID, name: 'notes' }) };
}

describe('client.extension({ id, name }).call(action, body)', () => {
  it('sends POST /conversations/{id}/extensions/{extension}/{action} with the body and answers its JSON', async () => {
    const { server, notes } = served();

    await expect(notes.call('add-note', { title: 'a' })).resolves.toEqual({ added: 2 });

    expect(server.calls).toEqual([
      {
        name: 'callExtensionAction',
        call: {
          params: { id: ID, extension: 'notes', action: 'add-note' },
          body: { title: 'a' },
        },
      },
    ]);
  });

  it('sends {} for a call with no body, and keeps null and other JSON values as they are', async () => {
    const { server, notes } = served();

    await notes.call('ping');
    await notes.call('ping', null);
    await notes.call('ping', [1, 'two']);
    await notes.call('ping', 0);

    expect(server.calls.map(({ call }) => call.body)).toEqual([{}, null, [1, 'two'], 0]);
  });

  it.each([null, 0, 'text', [1, { a: null }]])('answers any JSON value: %j', async (answer) => {
    await expect(served(answer).notes.call('ping')).resolves.toEqual(answer);
  });

  it('parses the answer with a schema the caller gives, and types it', async () => {
    const { notes } = served({ added: 2 });
    const added = await notes.call(
      'add-note',
      { title: 'a' },
      { schema: z.object({ added: z.number() }) },
    );

    expect(added.added + 1).toBe(3);
  });

  it('throws an AnswerError when the answer does not match the caller’s schema', async () => {
    const { notes } = served({ added: 'two' });

    await expect(
      notes.call('add-note', { title: 'a' }, { schema: z.object({ added: z.number() }) }),
    ).rejects.toMatchObject({ name: 'AnswerError' });
  });

  it('hands the caller’s signal to the request, so aborting it stops the action on the backend', async () => {
    const signals: (AbortSignal | null | undefined)[] = [];
    const client = createClient({
      url: 'http://server.test',
      token: 'secret-token-0123456789',
      fetch: async (_input, init) => {
        signals.push(init?.signal);

        return Response.json({});
      },
    });
    const gone = new AbortController();

    await client.extension({ id: ID, name: 'notes' }).call('ping', {}, { signal: gone.signal });

    expect(signals).toHaveLength(1);
    gone.abort();
    expect(signals[0]?.aborted).toBe(true);
  });

  it.each<FakeRefusal['refuse']>([
    { status: 400, code: 'bad_request', message: 'title: Invalid input: expected string' },
    { status: 404, code: 'not_found', message: 'Extension notes serves no action ping' },
    { status: 500, code: 'internal', message: 'The server failed; see its log' },
  ])('surfaces a $status $code as a typed refusal', async (refuse) => {
    const server = fakeServer({ callExtensionAction: () => ({ refuse }) });
    const notes = clientOn(server).extension({ id: ID, name: 'notes' });

    await expect(notes.call('ping')).rejects.toMatchObject({ name: 'RefusedError', ...refuse });
  });

  it.each(['..', '.', 'a/b', '%2e%2e', '%2F', 'Notes', 'notes.add', '', ' ', 'x'.repeat(129)])(
    'sends nothing for the name %j, which is not a kebab name: an InvalidParamError',
    async (bad) => {
      const { server, notes } = served();
      const asExtension = clientOn(server).extension({ id: ID, name: bad });

      await expect(notes.call(bad)).rejects.toMatchObject({
        name: 'InvalidParamError',
        param: 'action',
      });
      await expect(asExtension.call('ping')).rejects.toMatchObject({
        name: 'InvalidParamError',
        param: 'extension',
      });
      expect(server.calls).toEqual([]);
    },
  );

  it('sends nothing for a conversation id that is not a UUID, so `..` never reaches another route', async () => {
    const server = fakeServer({ callExtensionAction: () => ({}) });
    const client = clientOn(server);

    await expect(
      client.call('callExtensionAction', {
        id: '..',
        extension: 'notes',
        action: 'ping',
        body: {},
      }),
    ).rejects.toMatchObject({ name: 'InvalidParamError', param: 'id' });
    await expect(
      client.call('callExtensionAction', { id: ID, extension: '..', action: 'ping', body: {} }),
    ).rejects.toMatchObject({ name: 'InvalidParamError', param: 'extension' });
    expect(server.calls).toEqual([]);
  });
});
