import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { collect } from '../../testing/collect.fake.js';
import {
  AGENT_CURRENT,
  AGENT_OLD,
  HISTORIES,
  MAIN_HISTORY,
} from '../../testing/history-world.constants.js';
import {
  expectMainHistory,
  expectSettled,
  goldenText,
  identityOf,
  openHistoryWorld,
  textIn,
} from '../../testing/history-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('history-notice-shapes-');
const BACKUP = '.before-5';

type World = Awaited<ReturnType<typeof openHistoryWorld>>;

/** Every record the live reader reads of the conversation's histories, by file. */
async function recordsOf(world: World): Promise<Record<string, unknown[]>> {
  const read: Record<string, unknown[]> = {};

  for (const name of HISTORIES) {
    const session = name.startsWith('agents/')
      ? sessionIdSchema.parse(path.basename(name).replace('.history.jsonl', ''))
      : undefined;

    read[name] = await collect(world.store.history({ id: world.id, session }).read());
  }

  return read;
}

describe('the history notice shapes step on the fixture v4/old-notices', () => {
  it('moves the conversation to version 5 and rewrites each history with an old notice to the golden output', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    expect(await world.runner.makeCurrent(world.id)).toEqual({
      from: 4,
      to: 5,
      steps: 1,
      current: true,
    });
    expect(await readFormatVersion({ folder: world.folder })).toBe(5);

    for (const name of [MAIN_HISTORY, AGENT_OLD]) {
      expect(await textIn({ folder: world.folder, name })).toBe(await goldenText(name));
    }
  });

  it('keeps the original of each rewritten history beside it, byte for byte, and none of the other', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const before = await snapshotOf(world.folder);

    await world.runner.makeCurrent(world.id);

    const after = await snapshotOf(world.folder);

    for (const name of [MAIN_HISTORY, AGENT_OLD]) {
      expect(after[`${name}${BACKUP}`]).toBe(before[name]);
      expect(after[name]).not.toBe(before[name]);
    }

    expect(Object.keys(after)).not.toContain(`${AGENT_CURRENT}${BACKUP}`);
    expect(after[AGENT_CURRENT]).toBe(before[AGENT_CURRENT]);
  });

  it('does not write a history with no old notice: the file is the same inode, with the same time', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const file = path.join(world.folder, AGENT_CURRENT);
    const before = await identityOf(file);

    await world.runner.makeCurrent(world.id);

    expect(await identityOf(file)).toBe(before);
    expect((await readdir(path.join(world.folder, 'agents'))).toSorted()).toEqual([
      path.basename(AGENT_OLD),
      `${path.basename(AGENT_OLD)}${BACKUP}`,
      path.basename(AGENT_CURRENT),
    ]);
  });

  it('is read by the live reader to the records it read before, in every history', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const before = await recordsOf(world);

    await world.runner.makeCurrent(world.id);

    const after = await recordsOf(world);

    expect(after).toEqual(before);
    expect(after[MAIN_HISTORY]).toHaveLength(6);
  });

  it('keeps the number of lines and the seq of every line', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const original = await snapshotOf(world.folder);

    await world.runner.makeCurrent(world.id);

    for (const name of HISTORIES) {
      const lines = (await textIn({ folder: world.folder, name })).split('\n');
      const was = Buffer.from(original[name]?.split(' ')[2] ?? '', 'base64')
        .toString('utf8')
        .split('\n');

      expect(lines).toHaveLength(was.length);
      expect(lines.map((line) => line.slice(0, 11))).toEqual(was.map((line) => line.slice(0, 11)));
    }
  });

  it('copies the lines that are not old notices as they were, byte for byte', async () => {
    const world = await openHistoryWorld({ root: temp.path() });
    const before = (await textIn({ folder: world.folder, name: MAIN_HISTORY })).split('\n');

    await world.runner.makeCurrent(world.id);

    const after = (await textIn({ folder: world.folder, name: MAIN_HISTORY })).split('\n');

    // The two lines with an old snapshot are the only ones that differ: seq 1 and seq 3.
    expect(after.filter((line, index) => line !== before[index])).toHaveLength(2);
    expect(after[0]).toBe(before[0]);
    expect(after[2]).toBe(before[2]);
    expect(after[4]).toBe(before[4]);
    expect(after[5]).toBe(before[5]);
  });

  it('writes nothing at a second run', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await world.runner.makeCurrent(world.id);
    await expectSettled(world);
  });

  it('is run by the decorated store at the first access, before anything can write the history, and told once', async () => {
    const world = await openHistoryWorld({ root: temp.path() });

    await world.upgrading.channels(world.id);

    const told = world.events.filter(({ kind }) => kind === 'upgraded');

    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ from: 4, to: 5, steps: 1 });
    await expectMainHistory({ folder: world.folder, form: 'new' });
    expect(world.progress.map(({ done, total }) => ({ done, total }))).toEqual([
      { done: 0, total: undefined },
      { done: 0, total: 2 },
      { done: 1, total: 2 },
      { done: 2, total: 2 },
    ]);
  });
});
