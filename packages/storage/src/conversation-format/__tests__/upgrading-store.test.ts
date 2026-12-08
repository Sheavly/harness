import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { filesOf, snapshotOf } from '../../testing/channel-migration.fake.js';
import { failingBeforeSecondStep, heldWrite } from '../../testing/failing-step.fake.js';
import { countedSteps, notesFile, testSteps } from '../../testing/format-steps.fake.js';
import { openFormatWorld, plantVersionFile, refusalOf } from '../../testing/format-world.fake.js';
import { interceptedCalls } from '../../testing/store-calls.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('upgrading-store-');
const NOTES = notesFile();

describe('every call that reads or writes a conversation', () => {
  it.each(interceptedCalls())('makes the conversation current first: %s', async (_name, call) => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await Promise.allSettled([call({ store: world.upgrading, id: world.id })]);

    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });

  it.each(interceptedCalls())(
    'is refused for a newer form, and touches nothing, byte for byte: %s',
    async (_name, call) => {
      const { steps, ran } = countedSteps();
      const world = await openFormatWorld({ root: temp.path(), steps });
      const planted = await plantVersionFile({ world, text: '{"version":9}' });
      const refusal = await refusalOf(call({ store: world.upgrading, id: world.id }));

      expect(refusal.format).toBe('newer_version');
      expect(ran).toEqual([]);
      expect(await snapshotOf(temp.path())).toEqual(planted);
    },
  );

  it.each(interceptedCalls())(
    'is refused for a version file it cannot read, and touches nothing: %s',
    async (_name, call) => {
      const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

      const planted = await plantVersionFile({ world, text: 'garbage' });
      const refusal = await refusalOf(call({ store: world.upgrading, id: world.id }));

      expect(refusal.format).toBe('unreadable_version_file');
      expect(await snapshotOf(temp.path())).toEqual(planted);
    },
  );
});

describe('the handles the store gives out', () => {
  it('are given at once and touch nothing until a call is made on them', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });
    const before = await snapshotOf(temp.path());
    const { upgrading, id } = world;

    upgrading.history({ id });
    upgrading.channel({ id, channel: 'main' });
    upgrading.shell(id);
    upgrading.queue(id);
    upgrading.outputs(id);
    upgrading.attachments(id);
    upgrading.legacyStream(id);
    upgrading.migrateChannels(id);

    expect(await snapshotOf(temp.path())).toEqual(before);
    expect(world.events).toEqual([]);
  });

  it('refuse a name that is not safe when it is asked for, as the raw store does', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    expect(() => world.upgrading.channel({ id: world.id, channel: '../x' })).toThrow();
    expect(() =>
      world.upgrading.history({ id: world.id, session: sessionIdSchema.parse('../x') }),
    ).toThrow();
  });
});

describe('a call that finds the conversation current', () => {
  it('does not run a step again, or tell anything, or write', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });

    await world.upgrading.channels(world.id);
    ran.length = 0;

    const before = await snapshotOf(temp.path());

    await world.upgrading.channels(world.id);
    await world.upgrading.shell(world.id).load();

    expect(ran).toEqual([]);
    expect(world.events).toHaveLength(1);
    expect(await snapshotOf(temp.path())).toEqual(before);
  });

  it('is told once as an upgrade, with counts and no more', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await world.upgrading.channels(world.id);

    expect(world.events).toEqual([
      expect.objectContaining({ kind: 'upgraded', id: world.id, from: 0, to: 3, steps: 3 }),
    ]);
    expect(Object.keys(world.events[0] ?? {}).toSorted()).toEqual(
      ['durationMs', 'from', 'id', 'kind', 'steps', 'to'].toSorted(),
    );
  });
});

describe('calls that arrive together', () => {
  it('share one upgrade: every step runs once, and every call finds the conversation current', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });
    const { upgrading, id } = world;

    await Promise.all([
      upgrading.channels(id),
      upgrading.shell(id).load(),
      upgrading.queue(id).load(),
      upgrading.channel({ id, channel: 'main' }).head(),
      upgrading.history({ id }).append([{ seq: 0, entry: { role: 'user', content: 'hi' } }]),
    ]);

    expect(ran).toEqual(['notes-versioned', 'channel-added', 'notes-done']);
    expect(world.events).toHaveLength(1);
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });
});

describe('a conversation that is refused', () => {
  it('is refused again at every call, never remembered as fine, and told as a refusal once', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await writeFile(world.formatFile, '{"version":9}');

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('newer_version');
    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('newer_version');
    expect(world.events).toEqual([{ kind: 'refused', id: world.id, reason: 'newer_version' }]);
  });

  it('is found again once the file is repaired', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await writeFile(world.formatFile, 'garbage');
    await refusalOf(world.upgrading.channels(world.id));
    await rm(world.formatFile);

    expect(await world.upgrading.channels(world.id)).toContain('main');
  });

  it('is still listed and found, which read the index only', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await writeFile(world.formatFile, '{"version":9}');

    expect((await world.upgrading.list()).map(({ id }) => id)).toEqual([world.id]);
    expect((await world.upgrading.get(world.id))?.id).toBe(world.id);
  });

  it('stays at the version it had when a step fails, and is refused as failed', async () => {
    const world = await openFormatWorld({
      root: temp.path(),
      steps: testSteps(),
      hook: failingBeforeSecondStep(),
    });

    expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('upgrade_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
    expect(world.events).toEqual([{ kind: 'refused', id: world.id, reason: 'upgrade_failed' }]);
  });
});

describe('the conversations a listing names', () => {
  it('are not upgraded by it: list and get pass through untouched', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });
    const before = await snapshotOf(temp.path());

    await world.upgrading.list();
    await world.upgrading.get(world.id);

    expect(ran).toEqual([]);
    expect(await snapshotOf(temp.path())).toEqual(before);
  });

  it('keep a log that passes through: a line goes to log.jsonl with no upgrade', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await world.upgrading.logSink(world.id)({
      level: 'error',
      event: 'a.failed',
      time: 1,
      service: 'x',
    });

    expect(await filesOf(world.folder)).toContain('log.jsonl');
    expect(await readFormatVersion({ folder: world.folder })).toBeUndefined();
    expect(await readFile(path.join(world.folder, NOTES), 'utf8')).not.toContain('"v"');
  });
});

describe('deleting a conversation', () => {
  it('waits for an upgrade under way, then removes the conversation', async () => {
    const write = heldWrite();
    const world = await openFormatWorld({
      root: temp.path(),
      steps: testSteps({ midWrite: write.hold }),
    });
    const upgrade = world.upgrading.channels(world.id);

    await write.reached;

    let deleted = false;
    const removal = world.upgrading.delete(world.id).then(() => {
      deleted = true;
    });

    await sleep(30);

    expect(deleted).toBe(false);

    write.release();
    await upgrade;
    await removal;

    expect(await world.upgrading.get(world.id)).toBeUndefined();
    expect(await filesOf(temp.path())).toEqual([]);
  });

  it('removes a conversation that is refused, which a person may want gone', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await writeFile(world.formatFile, '{"version":9}');
    await refusalOf(world.upgrading.channels(world.id));
    await world.upgrading.delete(world.id);

    expect(await world.upgrading.get(world.id)).toBeUndefined();
  });
});
