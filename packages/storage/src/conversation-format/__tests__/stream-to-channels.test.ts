import { readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { FormatStep } from '@sheavly/core/store/format.types';
import { StreamToChannelsStep } from '@sheavly/runtime/format-steps/stream-to-channels/stream-to-channels-step.service';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import { dyingAt } from '../../testing/failing-step.fake.js';
import { refusalOf } from '../../testing/format-world.fake.js';
import { streamOnlyPlace } from '../../testing/stream-only.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FORMAT_STEPS, FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('stream-to-channels-');
const root = (name: string) => path.join(temp.path(), name);

/** A run over a conversation that is already at version 1 steps nowhere and writes nothing. */
async function expectRunWritesNothing(world: Awaited<ReturnType<typeof openStreamWorld>>) {
  const settled = await snapshotOf(world.folder);

  expect(await world.runner.makeCurrent(world.id)).toMatchObject({ from: 1, steps: 0 });
  expect(await snapshotOf(world.folder)).toEqual(settled);
}

describe('the stream to channels step, the first of the chain', () => {
  it('is step 0 to 1, and the chain leads to version 1', () => {
    expect(FORMAT_STEPS[0]).toBeInstanceOf(StreamToChannelsStep);
    expect(FORMAT_STEPS[0]).toMatchObject({ name: 'stream-to-channels', from: 0, to: 1 });
    expect(FORMAT_VERSION).toBe(1);
  });

  it('runs for a conversation stored as a stream, which has no channel and no version file', async () => {
    const world = await openStreamWorld({ root: root('run') });

    expect(await world.store.channels(world.id)).toEqual([]);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 1,
      steps: 1,
      current: true,
    });

    const channels = await world.store.channels(world.id);

    expect(channels).toContain('tree');
    expect(channels.length).toBeGreaterThan(2);
  });

  it('leaves the stream and the history as they were, and adds the channels and the version', async () => {
    const world = await openStreamWorld({ root: root('adds') });
    const before = await snapshotOf(world.folder);

    await world.runner.makeCurrent(world.id);

    const after = await snapshotOf(world.folder);

    for (const [file, bytes] of Object.entries(before)) expect(after[file]).toBe(bytes);

    expect(Object.keys(after).filter((file) => !(file in before))).toEqual(
      expect.arrayContaining(['channels/tree.jsonl', 'format.json']),
    );
  });

  it('says what a converted conversation is: format.json holds the version it reached, and nothing else', async () => {
    const world = await openStreamWorld({ root: root('says') });

    await world.runner.makeCurrent(world.id);

    expect(JSON.parse(await readFile(world.formatFile, 'utf8'))).toEqual({ version: 1 });
  });

  it('does not run again: a second run writes nothing', async () => {
    const world = await openStreamWorld({ root: root('again') });

    await world.runner.makeCurrent(world.id);
    await expectRunWritesNothing(world);
  });

  it('moves the version only after the channels are in place and have passed the check', async () => {
    const seen: { channels: string[]; version: number | undefined }[] = [];
    const { folder } = streamOnlyPlace({ workspace: path.join(root('after'), 'workspace') });
    const world = await openStreamWorld({
      root: root('after'),
      hook: async ({ point }) => {
        if (point !== 'before_version') return;

        seen.push({
          channels: await readdir(path.join(folder, 'channels')),
          version: await readFormatVersion({ folder }),
        });
      },
    });

    await world.runner.makeCurrent(world.id);

    expect(seen).toHaveLength(1);
    expect(seen[0]?.channels).toContain('tree.jsonl');
    expect(seen[0]?.version).toBeUndefined();
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
  });

  it('is refused as failed, with no version, when its result does not pass its check', async () => {
    const [step] = FORMAT_STEPS;
    const empty: FormatStep[] = step
      ? [{ ...step, run: async () => undefined, verify: (files) => step.verify(files) }]
      : [];
    const world = await openStreamWorld({ root: root('check'), steps: empty });

    expect((await refusalOf(world.runner.makeCurrent(world.id))).format).toBe('step_check_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect(await world.store.channels(world.id)).toEqual([]);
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

  it('does nothing for a conversation that has channels, whatever else it holds', async () => {
    const world = await openStreamWorld({ root: root('has') });

    await world.runner.makeCurrent(world.id);
    await rm(world.formatFile);
    await expectRunWritesNothing(world);
  });

  it('does nothing for a new conversation, which has no stream: no version file is written', async () => {
    const world = await openStreamWorld({ root: root('new') });

    await rm(path.join(world.folder, 'stream.jsonl'));

    const before = await snapshotOf(world.folder);

    expect(await world.runner.makeCurrent(world.id)).toMatchObject({ from: 1, steps: 0 });
    expect(await snapshotOf(world.folder)).toEqual(before);
  });
});

describe('the decorated store, which makes a conversation current at its first access', () => {
  it.each([
    [
      'channels',
      async (world: Awaited<ReturnType<typeof openStreamWorld>>) =>
        world.upgrading.channels(world.id),
    ],
    [
      'history',
      async (world: Awaited<ReturnType<typeof openStreamWorld>>) =>
        collect(world.upgrading.history({ id: world.id }).read()),
    ],
    [
      'a channel',
      async (world: Awaited<ReturnType<typeof openStreamWorld>>) =>
        collect(world.upgrading.channel({ id: world.id, channel: 'tree' }).read()),
    ],
  ])('converts a conversation stored as a stream at the first %s', async (name, access) => {
    const world = await openStreamWorld({ root: root(`first-${name.replaceAll(' ', '-')}`) });

    await access(world);

    expect(await world.store.channels(world.id)).toContain('tree');
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
    expect(world.events.filter(({ kind }) => kind === 'upgraded')).toMatchObject([
      { from: 0, to: 1, steps: 1 },
    ]);
  });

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

    expect(await restarted.runner.makeCurrent(restarted.id)).toEqual({
      from: 1,
      to: 1,
      steps: 0,
      current: true,
    });
    expect(await restarted.store.channels(restarted.id)).toContain('tree');
  });
});
