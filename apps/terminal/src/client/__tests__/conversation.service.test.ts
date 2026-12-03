import { describe, expect, it } from 'vitest';
import { fakeServer } from '@sheavly/client/testing/fake-server.fake';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { RemoteConversation } from '../conversation.service.js';
import { FAKE_ID as ID, openOnFake } from '../../testing/remote-conversation.fake.js';
import { queuedAnswer } from '../../chat/testing/prompt-answers.fake.js';

/** Two models' ids: the backend has `DEEP` and not `OTHER`. */
const DEEP = '9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b71';
const OTHER = '00000000-0000-4000-8000-000000000000';

describe('RemoteConversation', () => {
  it('reopens a saved conversation without creating a new one', async () => {
    const server = fakeServer({ reopenConversation: () => ({ id: ID }) });
    const conversation = await RemoteConversation.reopen({
      backend: {
        url: 'http://backend.test',
        token: 't',
        stop: async () => undefined,
        fetch: server.fetch,
      },
      id: ID,
    });

    expect(conversation.id).toBe(ID);
    expect(server.calls.map((call) => call.name)).toEqual(['reopenConversation']);
    expect(server.calls[0]?.call).toEqual({ params: { id: ID } });
  });

  it('reads the history so far', async () => {
    const { conversation } = await openOnFake({
      handlers: { getMessages: () => ({ messages: [{ role: 'user', content: 'hi' }] }) },
    });

    expect(await conversation.messages()).toEqual([{ role: 'user', content: 'hi' }]);
  });

  it('submits a line and answers what the backend did with it, without reading any stream', async () => {
    const { conversation, server } = await openOnFake({
      handlers: { sendPrompt: () => queuedAnswer(['first', 'hi']) },
    });

    expect(await conversation.submit('hi')).toEqual(queuedAnswer(['first', 'hi']));
    expect(server.calls.map(({ name }) => name)).toEqual(['startConversation', 'sendPrompt']);
    expect(server.calls.find(({ name }) => name === 'sendPrompt')?.call).toEqual({
      params: { id: ID },
      body: { text: 'hi' },
    });
  });

  it('throws the backend’s refusal of a submitted line, with its code', async () => {
    const { conversation } = await openOnFake({
      handlers: { sendPrompt: () => ({ refuse: { status: 409, code: 'cannot_queue' } }) },
    });

    await expect(conversation.submit('hi')).rejects.toMatchObject({
      name: 'RefusedError',
      code: 'cannot_queue',
    });
  });

  it('asks the backend to stop what the conversation runs', async () => {
    const { conversation, server } = await openOnFake({});

    await conversation.stop();
    expect(server.calls.at(-1)?.name).toBe('stopPrompt');
  });

  it('switches to a model by id, and says false for one the backend hasn’t, without throwing', async () => {
    const { conversation } = await openOnFake({
      handlers: {
        switchModel: ({ body }) =>
          (body as { id: string }).id === DEEP
            ? undefined
            : { refuse: { status: 422, code: 'unknown_model' } },
      },
    });

    expect(await conversation.useModel(modelIdSchema.parse(DEEP))).toBe(true);
    expect(await conversation.useModel(modelIdSchema.parse(OTHER))).toBe(false);
  });

  it('sends the id and nothing else: the label is never what is switched by', async () => {
    const { conversation, server } = await openOnFake({
      handlers: { switchModel: () => undefined },
    });

    await conversation.useModel(modelIdSchema.parse(DEEP));
    expect(server.calls.find(({ name }) => name === 'switchModel')?.call.body).toEqual({
      id: DEEP,
    });
  });

  it('throws any other refusal, with the backend’s code', async () => {
    const { conversation } = await openOnFake({
      handlers: { switchModel: () => ({ refuse: { status: 404, code: 'not_found' } }) },
    });

    await expect(conversation.useModel(modelIdSchema.parse(DEEP))).rejects.toMatchObject({
      name: 'RefusedError',
      code: 'not_found',
    });
  });

  it('searches skills with a typed body, and lists them all without one', async () => {
    const { conversation, server } = await openOnFake({
      handlers: { querySkills: () => ({ skills: [] }) },
    });

    await conversation.skills('rev');
    await conversation.skills();

    expect(
      server.calls.filter(({ name }) => name === 'querySkills').map(({ call }) => call.body),
    ).toEqual([{ search: 'rev' }, {}]);
  });
});
