import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { channelShapeOf } from '@sheavly/testing/store/channel-shape.fake';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { goldenShapeOf, listFixtures, placeFixture } from '../../testing/format-fixture.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../../conversation-store/conversation-store.service.js';
import { FormatRunner } from '../format-runner.service.js';

const temp = useTempFolder('format-stream-forms-');

useFixedClock();

/**
 * The fixtures of the forms the steps read that the plain stream fixture does not hold, converted
 * by the chain: a stream with entry shapes older than today's schema (`old-shapes`), a conversation
 * with channels and neither a tree nor a stream (`half-form`), a damaged tree beside a stream
 * (`damaged-tree`) and a version 1 conversation whose stream is empty (`empty-stream`). Each golden
 * output was made by the code that read those forms from the store, before the steps held their own
 * readers, and a move of the readers must not change it.
 */
async function placed(name: string) {
  const fixture = listFixtures().find((each) => each.name === name);

  if (!fixture) throw new Error(`the fixture ${name} is not there`);

  const place = await placeFixture({ fixture, root: temp.path() });
  const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });
  const runner = new FormatRunner({ store, conversations: place.conversations });

  return { ...place, store, runner };
}

describe('the chain over a stream with entry shapes older than the schema', () => {
  it('makes the channels of the golden output: mode is effort, a queue line has an id, a task has a kind', async () => {
    const { id, store, runner } = await placed('old-shapes');

    await runner.makeCurrent(id);

    expect(await channelShapeOf({ store, id })).toEqual(await goldenShapeOf('fixture-old-shapes'));
  });
});

describe('the chain over a half form: channels, no tree and no stream', () => {
  it('starts at version 3 and leaves the channels as the golden output has them', async () => {
    const { id, store, runner } = await placed('half-form');

    expect(await runner.makeCurrent(id)).toMatchObject({ from: 3, to: 5 });
    expect(await channelShapeOf({ store, id })).toEqual(await goldenShapeOf('fixture-half-form'));
  });
});

describe('the chain over a damaged tree with a stream', () => {
  it('reaches the current version and leaves the damaged tree as it was, byte for byte', async () => {
    const { id, store, runner, folder } = await placed('damaged-tree');
    const tree = await readFile(path.join(folder, 'channels', 'tree.jsonl'), 'utf8');

    expect(await runner.makeCurrent(id)).toMatchObject({ from: 2, to: 5 });
    expect(await readFile(path.join(folder, 'channels', 'tree.jsonl'), 'utf8')).toBe(tree);

    const readable = {
      channel: (params: Parameters<typeof store.channel>[0]) => store.channel(params),
      channels: async (conversation: typeof id) =>
        (await store.channels(conversation)).filter((channel) => channel !== 'tree'),
    };

    expect(await channelShapeOf({ store: readable, id })).toEqual(
      await goldenShapeOf('fixture-damaged-tree'),
    );
  });
});

describe('the chain over a version 1 conversation with channels and an empty stream', () => {
  it('is refused as not current, with its files as they were', async () => {
    const { id, runner, folder } = await placed('empty-stream');
    const before = await snapshotOf(folder);

    await expect(runner.makeCurrent(id)).rejects.toBeInstanceOf(ConversationFormatError);
    expect({ ...(await snapshotOf(folder)), 'format.json': '' }).toEqual({
      ...before,
      'format.json': '',
    });
  });

  it('names the step that has no input, and the version it stopped at', async () => {
    const { id, runner } = await placed('empty-stream');

    await expect(runner.makeCurrent(id)).rejects.toThrow(
      /stuck at format 1: step tree-for-channels/,
    );
  });
});
