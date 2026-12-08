import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { channelShapeOf, entryKindCounts } from '@sheavly/testing/store/channel-shape.fake';
import { fixturesFolder, listFixtures, placeFixture } from '../../testing/format-fixture.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../../conversation-store/conversation-store.service.js';
import { FormatRunner } from '../format-runner.service.js';

const temp = useTempFolder('stream-to-channels-golden-');

/**
 * The output of the step on the fixture `v0/stream-only`, committed once: every channel the step
 * makes, with each id (an item's, a message's, a model's) numbered by its place, since a migration
 * mints item ids at random. It pins what the live builder writes: a change to the builder, to the
 * entry writers it uses or to the stream reader that alters one entry fails here, and the change
 * that does it copies the builder into the step's folder first (see the step's header).
 */
async function golden() {
  const text = await readFile(
    path.join(fixturesFolder(), 'golden', 'stream-to-channels.json'),
    'utf8',
  );

  return z
    .array(z.object({ channel: z.string(), entries: z.array(z.unknown()) }))
    .parse(JSON.parse(text));
}

/** The fixture `v0/stream-only` converted by the chain, as its channels read. */
async function convertedFixture() {
  const fixture = listFixtures().find(
    ({ version, name }) => version === 0 && name === 'stream-only',
  );

  if (!fixture) throw new Error('the fixture is not there');

  const placed = await placeFixture({ fixture, root: temp.path() });
  const store = new FileConversationStore({ folder: temp.path(), onProblem: () => undefined });

  await new FormatRunner({ store, conversations: placed.conversations }).makeCurrent(placed.id);

  return channelShapeOf({ store, id: placed.id });
}

describe('the golden output of the stream to channels step', () => {
  it('is what the chain makes of the fixture v0/stream-only', async () => {
    expect(await convertedFixture()).toEqual(await golden());
  });

  it('is the same when the history is the oldest form, a history.json array of messages', async () => {
    const world = await openStreamWorld({
      root: path.join(temp.path(), 'oldest'),
      oldestHistory: true,
    });

    await world.runner.makeCurrent(world.id);

    expect(await channelShapeOf({ store: world.store, id: world.id })).toEqual(await golden());
  });

  it('has a tree, the main agent, its sub-agent and the command, and fails when an entry changes', async () => {
    const expected = await golden();

    expect(expected.map(({ channel }) => channel)).toEqual(['tree', 'a1', 'a2', 'c3']);
    expect(entryKindCounts(expected)[1]).toMatchObject({ opened: 1, run_started: 2, item: 4 });

    const drifted = structuredClone(await convertedFixture());
    const [tree] = drifted;

    tree?.entries.push({ type: 'an entry the builder began to write' });

    expect(drifted).not.toEqual(expected);
  });
});
