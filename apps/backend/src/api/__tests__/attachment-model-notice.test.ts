import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { inlineAttachment } from '@sheavly/client/attachment/attachment-input.helper';
import { followConversation } from '@sheavly/client/client/follow.helper';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { profileIdSchema } from '@sheavly/protocol/profile/profile.validator';
import { fakeFetchSequence } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { PNG_BYTES } from '../../testing/attachment-api.fake.js';
import { testBackend } from '../../testing/backend.fake.js';
import { seedModel } from '../../testing/seed-model.fake.js';
import { clientOverSocket } from '../../testing/socket-client.fake.js';
import { allowedRequests } from '../request-origin.utils.js';

// The real backend with a fake model behind `fetch`. The default model's file lists `native`; a
// second model takes images. The details, the answer to a prompt and `prompt_started` say what the
// model in use sees.

const folders = useTempFolders({ prefix: 'attachment-notice-', names: ['app'] });
const say = (text: string) => [{ type: 'response.output_text.delta', delta: text }];
const PROFILE = profileIdSchema.parse('00000000-0000-4000-8000-000000000001');
const DEFAULT = modelIdSchema.parse('00000000-0000-4000-8000-000000000002');
const VISION = modelIdSchema.parse('00000000-0000-4000-8000-000000000003');
const image = inlineAttachment({ bytes: PNG_BYTES, mediaType: 'image/png', name: 'shot.png' });
const note = inlineAttachment({
  bytes: new TextEncoder().encode('hello'),
  mediaType: 'text/plain',
  name: 'note.txt',
});

async function world(native: string[] | undefined) {
  const model = fakeFetchSequence({ responses: [say('ok'), say('ok'), say('ok')] });
  let gate: Promise<void> | undefined;
  const backend = testBackend({
    home: path.join(folders.base, 'sheavly'),
    workspace: folders.app,
    allowed: allowedRequests(),
    fetch: async (input, init) => {
      await gate;

      return model.fetch(input, init);
    },
  });
  const made = { ...backend, client: await clientOverSocket(backend) };

  await seedModel({ backend, ...(native && { native }) });
  await made.setup.putModel({
    profile: PROFILE,
    id: VISION,
    model: {
      name: 'Vision',
      adapter: 'openai',
      definition: { model: 'vision' },
      native: ['image/png'],
    },
  });
  await made.setup.putCredential({
    profile: PROFILE,
    model: VISION,
    secrets: { apiKey: 'fake-test-key' },
  });

  const { id } = await made.client.call('startConversation', { body: {} });

  return {
    ...made,
    id,
    /** Holds the model's replies until the returned function is called. */
    hold: () => {
      let open: () => void = () => undefined;

      gate = new Promise<void>((resolve) => (open = resolve));

      return open;
    },
    send: (attachments: (typeof image)[]) =>
      made.client.call('sendPrompt', { id, body: { text: 'look', attachments } }),
    nativeNow: async () => (await made.client.call('getConversation', { id })).model.native,
    isIdle: () => made.conversations.get(id).conversation.state === 'idle',
  };
}

type World = Awaited<ReturnType<typeof world>>;

/** The `prompt_started` updates of the conversation's stream, gathered until `stop` is called. */
async function watchStarts(made: World) {
  const stopping = new AbortController();
  const entries: StreamEntry[] = [];
  const reading = followConversation({
    client: made.client,
    id: made.id,
    body: {},
    signal: stopping.signal,
  }).then(async (followed) => {
    for await (const entry of followed) entries.push(entry);
  });

  return {
    started: () =>
      entries.flatMap((entry) =>
        entry.kind === 'queue' && entry.update.type === 'prompt_started' ? [entry.update] : [],
      ),
    stop: async () => {
      stopping.abort();
      // Aborting the follow is how it ends: it rejects with the abort, and nothing else may.
      await reading.catch((caughtError: unknown) => {
        if (!stopping.signal.aborted) throw caughtError;
      });
    },
  };
}

/** Starts a line whose reply is held, so the next one waits in the queue; `release` lets it end. */
async function runningFirstLine(made: World) {
  const release = made.hold();
  const watch = await watchStarts(made);

  await made.client.call('sendPrompt', { id: made.id, body: { text: 'first' } });
  await until(() => watch.started().length === 1);

  return { release, watch };
}

describe('the media types the model in use takes, in the conversation details', () => {
  it('lists [] for a model whose file says it sees no file', async () => {
    expect(await (await world([])).nativeNow()).toEqual([]);
  });

  it('lists the adapter’s types for a model with no list of its own', async () => {
    expect(await (await world(undefined)).nativeNow()).toContain('image/png');
  });

  it('is read again after a switch: the new model’s list, not the old one’s', async () => {
    const made = await world([]);

    await made.client.send('switchModel', { id: made.id, body: { id: VISION } });
    expect(await made.nativeNow()).toEqual(['image/png']);

    await made.client.send('switchModel', { id: made.id, body: { id: DEFAULT } });
    expect(await made.nativeNow()).toEqual([]);
  });
});

describe('a prompt that starts at once, with attachments', () => {
  it('names an image to a text-only model, in the answer and on prompt_started', async () => {
    const made = await world([]);
    const watch = await watchStarts(made);
    const answer = await made.send([image]);

    await until(() => watch.started().length === 1);
    await watch.stop();

    const [update] = watch.started();
    const [stored] = update?.attachments ?? [];
    const notices = [
      { attachment: stored?.attachment, name: 'shot.png', reason: 'not_seen_by_model' },
    ];

    expect(answer).toMatchObject({ status: 'started', attachmentNotices: notices });
    expect(update?.attachmentNotices).toEqual(notices);
  });

  it('says nothing to a vision model', async () => {
    const made = await world(['image/png']);
    const watch = await watchStarts(made);
    const answer = await made.send([image]);

    await until(() => watch.started().length === 1);
    await watch.stop();

    expect(answer).not.toHaveProperty('attachmentNotices');
    expect(watch.started()[0]).not.toHaveProperty('attachmentNotices');
  });

  it('never names a file that has a text form, whatever the model takes', async () => {
    const made = await world([]);
    const answer = await made.send([note, image]);

    expect(answer).toHaveProperty('attachmentNotices.length', 1);
    expect(answer).toMatchObject({ attachmentNotices: [{ name: 'shot.png' }] });

    await until(made.isIdle);
    expect(await made.send([note])).not.toHaveProperty('attachmentNotices');
  });
});

describe('a queued prompt with an image', () => {
  it('is judged when it starts: queued with no notice, noticed on prompt_started by the model it starts on', async () => {
    const made = await world([]);
    const { release, watch } = await runningFirstLine(made);
    const queued = await made.send([image]);

    expect(queued.status).toBe('queued');
    expect(queued).not.toHaveProperty('attachmentNotices');

    release();
    await until(() => watch.started().length === 2);
    await watch.stop();

    expect(watch.started()[1]?.attachmentNotices).toMatchObject([
      { name: 'shot.png', reason: 'not_seen_by_model' },
    ]);
  });

  it('is not noticed when the model was switched to one that takes images while it waited', async () => {
    const made = await world([]);
    const { release, watch } = await runningFirstLine(made);

    await made.send([image]);
    await made.client.send('switchModel', { id: made.id, body: { id: VISION } });

    release();
    await until(() => watch.started().length === 2);
    await watch.stop();

    expect(watch.started()[1]).not.toHaveProperty('attachmentNotices');
  });
});
