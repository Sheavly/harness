import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { StreamToChannelsStep } from '@sheavly/runtime/format-steps/stream-to-channels/stream-to-channels-step.service';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { dyingAt } from '../../testing/failing-step.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { expectRunWritesNothing, registerStepContract } from '../../testing/step-contract.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('stream-to-channels-');
const root = (name: string) => path.join(temp.path(), name);

describe('the stream to channels step, the first of the chain', () => {
  it('is step 0 to 1, and the first of the chain', () => {
    expect(FORMAT_STEPS[0]).toBeInstanceOf(StreamToChannelsStep);
    expect(FORMAT_STEPS[0]).toMatchObject({ name: 'stream-to-channels', from: 0, to: 1 });
  });

  it('runs for a conversation stored as a stream, which has no channel and no version file', async () => {
    const world = await openStreamWorld({ root: root('run') });

    expect(await world.store.channels(world.id)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    // The step wrote the tree with the channels and the agent channels in the item form, so the
    // two steps after it have nothing to do: their work is already there and the version moves past them.
    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 3,
      steps: 3,
      current: true,
    });

    const channels = await world.store.channels(world.id);

    expect(channels).toContain('tree');
    expect(channels.length).toBeGreaterThan(2);
  });

  it('says what a converted conversation is: format.json holds the version it reached, and nothing else', async () => {
    const world = await openStreamWorld({ root: root('says') });

    await world.runner.makeCurrent(world.id);

    expect(JSON.parse(await readFile(world.formatFile, 'utf8'))).toEqual({ version: 3 });
  });

  it('reports its counts as the runner’s progress: none done, then the channels written of the total', async () => {
    const world = await openStreamWorld({ root: root('progress') });

    await world.runner.makeCurrent(world.id);

    const [start, planned, ...written] = world.progress;

    expect(start).toMatchObject({ from: 0, to: 1, done: 0 });
    expect(start?.total).toBeUndefined();
    expect(planned).toMatchObject({ done: 0 });
    expect(planned?.total).toBeGreaterThan(2);
    expect(written.map(({ done }) => done)).toEqual(
      Array.from({ length: planned?.total ?? 0 }, (_, index) => index + 1),
    );
    expect(written.at(-1)?.done).toBe(planned?.total);
  });

  it('does nothing for a conversation that has channels, whatever else it holds: it reads as version 2 and only the version file is written', async () => {
    const world = await openStreamWorld({ root: root('has') });

    await world.runner.makeCurrent(world.id);
    await rm(world.formatFile);
    // What the first run reported is not what the test is about.
    world.progress.length = 0;

    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 2,
      to: 3,
      steps: 1,
      current: true,
    });
    expect(world.progress).toEqual([]);
    expect({ ...(await snapshotOf(world.folder)), 'format.json': '' }).toEqual({
      ...before,
      'format.json': '',
    });
    await expectRunWritesNothing(world);
  });

  it('does nothing for a new conversation, which has no stream: no version file is written', async () => {
    const world = await openStreamWorld({ root: root('new') });

    await rm(path.join(world.folder, 'stream.jsonl'));
    await expectRunWritesNothing(world);
  });
});

registerStepContract({
  index: 0,
  open: openStreamWorld,
  root,
  upgraded: { from: 0, to: 3, steps: 3 },
  channel: 'tree',
  added: ['channels/tree.jsonl', 'format.json'],
});

describe('the decorated store, which makes a conversation current at its first access', () => {
  it('reads the history of the converted conversation as it was written', async () => {
    const world = await openStreamWorld({ root: root('history') });

    expect((await collect(world.upgrading.history({ id: world.id }).read())).length).toBe(4);
  });

  it('is refused for a stream that cannot be read, and the conversation stays at its version', async () => {
    const world = await openStreamWorld({ root: root('broken') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0}\nnot json\n{"seq":2}\n');

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect(await world.store.channels(world.id)).toEqual([]);
  });
});

describe('a process that dies while the step runs', () => {
  it('leaves the stream and no version, and the next process converts it', async () => {
    const death = dyingAt({ point: 'before_verify', step: 'stream-to-channels' });
    const world = await openStreamWorld({ root: root('dies'), hook: death.hook });

    void world.runner.makeCurrent(world.id);
    await death.reached;

    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();

    const restarted = await openStreamWorld({ root: root('dies'), seed: false });

    // The channels and the tree are whole, so with no version file the detector reads the form
    // that has a tree: the stream step does not run again, and the version is written.
    expect(await restarted.runner.makeCurrent(restarted.id)).toEqual({
      from: 2,
      to: 3,
      steps: 1,
      current: true,
    });
    expect(await readFormatVersion({ folder: restarted.folder })).toBe(3);
    expect(await restarted.store.channels(restarted.id)).toContain('tree');
  });
});
