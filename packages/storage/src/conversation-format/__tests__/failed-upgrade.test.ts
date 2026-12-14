import { readFile, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { refusalOf } from '../../testing/format-world.fake.js';
import { openStreamWorld } from '../../testing/stream-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FAILED_UPGRADE_MEMORY_MS } from '../format-chain.constants.js';
import { FORMAT_VERSION } from '../format-steps.helper.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('failed-upgrade-');
const clock = useFixedClock();
const DAMAGED = '{"seq":0}\nnot json\n{"seq":2}\n';

/** A conversation stored as a stream whose stream is damaged, and the stream as it was. */
async function damagedWorld(name: string) {
  const world = await openStreamWorld({ root: path.join(temp.path(), name) });
  const stream = path.join(world.folder, 'stream.jsonl');
  const original = await readFile(stream, 'utf8');

  await writeFile(stream, DAMAGED);

  return { world, stream, original };
}

describe('a conversation whose upgrade failed', () => {
  it('is answered with the same refusal at every access, and its stream is read once', async () => {
    const { world } = await damagedWorld('polled');
    const first = await refusalOf(world.upgrading.channels(world.id));
    const readsOfFirst = world.store.streamReads;

    expect(first.format).toBe('upgrade_failed');
    expect(readsOfFirst).toBeGreaterThan(0);

    for (let poll = 0; poll < 49; poll += 1) {
      expect(await refusalOf(world.upgrading.channels(world.id))).toBe(first);
    }

    expect(world.store.streamReads).toBe(readsOfFirst);
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
  });

  it('is tried again when the stream is touched, though its size is the same', async () => {
    const { world, stream } = await damagedWorld('touched');

    await refusalOf(world.upgrading.channels(world.id));

    const readsOfFirst = world.store.streamReads;
    const laterSeconds = (clock.at + 5000) / 1000;

    await utimes(stream, laterSeconds, laterSeconds);

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    expect(world.store.streamReads).toBeGreaterThan(readsOfFirst);
  });

  it('is tried again when the stream is changed in size, though its modification time is put back', async () => {
    const { world, stream, original } = await damagedWorld('resized');
    const { mtimeMs } = await stat(stream);

    await refusalOf(world.upgrading.channels(world.id));
    await writeFile(stream, original);
    await utimes(stream, mtimeMs / 1000, mtimeMs / 1000);

    expect(Math.trunc((await stat(stream)).mtimeMs)).toBe(Math.trunc(mtimeMs));
    expect(await world.upgrading.channels(world.id)).toContain('tree');
  });

  it('is converted at the next access once the stream is repaired', async () => {
    const { world, stream, original } = await damagedWorld('repaired');

    await refusalOf(world.upgrading.channels(world.id));
    await refusalOf(world.upgrading.channels(world.id));
    await writeFile(stream, original);

    expect(await world.upgrading.channels(world.id)).toContain('tree');
    expect(await readFormatVersion({ folder: world.folder })).toBe(FORMAT_VERSION);
  });

  it('is tried again after the memory has expired, whatever the files look like', async () => {
    const { world } = await damagedWorld('expired');

    await refusalOf(world.upgrading.channels(world.id));

    const readsOfFirst = world.store.streamReads;

    clock.advance(FAILED_UPGRADE_MEMORY_MS - 1);
    await refusalOf(world.upgrading.channels(world.id));
    expect(world.store.streamReads).toBe(readsOfFirst);

    clock.advance(1);
    await refusalOf(world.upgrading.channels(world.id));
    expect(world.store.streamReads).toBeGreaterThan(readsOfFirst);
  });

  it('is told once in the log however often it is asked for', async () => {
    const { world } = await damagedWorld('told');

    for (let poll = 0; poll < 5; poll += 1) await refusalOf(world.upgrading.channels(world.id));

    expect(world.events.filter(({ kind }) => kind === 'refused')).toHaveLength(1);
  });
});

describe('a conversation refused for its version', () => {
  it('is not remembered: a repaired version file opens it at the next call', async () => {
    const world = await openStreamWorld({ root: path.join(temp.path(), 'version') });

    await writeFile(world.formatFile, '{"version":9}');
    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('newer_version');
    await writeFile(world.formatFile, `{"version":${String(FORMAT_VERSION)}}`);

    expect(await world.upgrading.channels(world.id)).toEqual([]);
    expect(world.store.streamReads).toBe(0);
  });
});
