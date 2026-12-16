import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { snapshotOf } from '../../testing/channel-migration.fake.js';
import { countedSteps, testSteps } from '../../testing/format-steps.fake.js';
import { failingBeforeSecondStep } from '../../testing/failing-step.fake.js';
import {
  openFormatWorld,
  plantVersionFile,
  refusalOf,
  seedConversation,
} from '../../testing/format-world.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { readFormatVersion } from '../format-version.helper.js';

const temp = useTempFolder('upgrading-store-make-current-');

/**
 * The maps that code of a file whose name holds `file` put one of `ids` in while `run` ran, found by
 * patching `Map.prototype.set` for that time and reading the call's stack: a map a store keeps a
 * conversation in, whatever it names it.
 */
async function mapsHolding(params: {
  file: string;
  ids: readonly string[];
  run: () => Promise<void>;
}): Promise<Map<unknown, unknown>[]> {
  const { file, ids, run } = params;
  const descriptor = Object.getOwnPropertyDescriptor(Map.prototype, 'set');
  const original: unknown = descriptor?.value;

  if (!descriptor || typeof original !== 'function') {
    throw new TypeError('Map.prototype.set is not a function');
  }

  const holders = new Set<Map<unknown, unknown>>();

  Object.defineProperty(Map.prototype, 'set', {
    ...descriptor,
    value(this: Map<unknown, unknown>, key: unknown, value: unknown) {
      // The frame after this one is the code that called `set`: the one the file name is for.
      const caller = String(new Error().stack).split('\n')[2] ?? '';

      if (ids.some((id) => id === key) && caller.includes(file)) holders.add(this);

      Reflect.apply(original, this, [key, value]);

      return this;
    },
  });

  try {
    await run();
  } finally {
    Object.defineProperty(Map.prototype, 'set', descriptor);
  }

  return [...holders];
}

/** Another conversation in the world's store, in the form before the steps. */
async function seedAnother(params: {
  world: Awaited<ReturnType<typeof openFormatWorld>>;
  n: number;
}) {
  const { world, n } = params;
  const id = conversationIdSchema.parse(`00000000-0000-4000-8000-00000000000${String(n)}`);

  await seedConversation({ store: world.store, conversations: world.conversations, id });

  return id;
}

describe('makeCurrent on the decorated store', () => {
  it('upgrades the conversation through the steps and says from where to where, and how many ran', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });

    const made = await world.upgrading.makeCurrent(world.id);

    expect([made.from, made.to, made.steps, made.current]).toEqual([0, 3, 3, true]);
    expect(ran).toEqual(['notes-versioned', 'channel-added', 'notes-done']);
    expect(await readFormatVersion({ folder: world.folder })).toBe(3);
  });

  it('changes nothing and says no step ran for a conversation already current', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });

    await world.upgrading.makeCurrent(world.id);
    ran.length = 0;

    expect(await world.upgrading.makeCurrent(world.id)).toMatchObject({ steps: 0, current: true });
    expect(ran).toEqual([]);
    expect(world.events).toHaveLength(1);
  });

  it('says the same for a conversation found current in a later process, with no step run', async () => {
    const first = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await first.upgrading.makeCurrent(first.id);

    const { steps, ran } = countedSteps();
    const later = await openFormatWorld({ root: temp.path(), steps, seed: false });

    expect(await later.upgrading.makeCurrent(later.id)).toMatchObject({ steps: 0, current: true });
    expect(ran).toEqual([]);
  });

  it('gives the callers that arrive during one upgrade that upgrade, not a second one', async () => {
    const { steps, ran } = countedSteps();
    const world = await openFormatWorld({ root: temp.path(), steps });
    const answers = await Promise.all([
      world.upgrading.makeCurrent(world.id),
      world.upgrading.makeCurrent(world.id),
    ]);

    expect(answers).toEqual([
      { from: 0, to: 3, steps: 3, current: true },
      { from: 0, to: 3, steps: 3, current: true },
    ]);
    expect(ran).toHaveLength(3);
  });

  /** The three test steps, the second of which has nothing to do (`optional`, or not). */
  async function worldWithIdleSecond(params: { optional: boolean }) {
    const [first, second, third] = testSteps();

    if (!first || !second || !third) throw new Error('no steps');

    const idle = { ...second, applies: async () => false };

    return openFormatWorld({
      root: temp.path(),
      steps: [first, params.optional ? { ...idle, optional: true as const } : idle, third],
    });
  }

  it('rejects with not_current for a step that is not optional and had nothing to do, and writes no version past it', async () => {
    const world = await worldWithIdleSecond({ optional: false });

    expect((await refusalOf(world.upgrading.makeCurrent(world.id))).format).toBe('not_current');
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
  });

  it('says an optional step that had nothing to do yet stopped the chain, and writes no version', async () => {
    const world = await worldWithIdleSecond({ optional: true });

    expect(await world.upgrading.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 1,
      steps: 1,
      current: false,
    });
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
  });

  it('names the optional step that failed and leaves the conversation at its version', async () => {
    const [first, second, ...rest] = testSteps();

    if (!first || !second) throw new Error('no steps');

    const world = await openFormatWorld({
      root: temp.path(),
      steps: [first, { ...second, optional: true as const }, ...rest],
      hook: failingBeforeSecondStep(),
    });

    expect(await world.upgrading.makeCurrent(world.id)).toEqual({
      from: 0,
      to: 1,
      steps: 1,
      current: false,
      skipped: 'channel-added',
    });
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
  });

  it('rejects with the refusal for a newer form, and changes nothing', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });
    const planted = await plantVersionFile({ world, text: '{"version":9}' });

    expect((await refusalOf(world.upgrading.makeCurrent(world.id))).format).toBe('newer_version');
    expect(await snapshotOf(temp.path())).toEqual(planted);
  });

  it('rejects with the refusal for a step that failed, and leaves the conversation at the version it had', async () => {
    const world = await openFormatWorld({
      root: temp.path(),
      steps: testSteps(),
      hook: failingBeforeSecondStep(),
    });

    expect((await refusalOf(world.upgrading.makeCurrent(world.id))).format).toBe('upgrade_failed');
    expect(await readFormatVersion({ folder: world.folder })).toBe(1);
  });
});

describe('what the decorated store keeps of the runs it made', () => {
  it('is nothing per conversation but the set of ones found current: the report goes to the callers that waited', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });
    const ids = [world.id, await seedAnother({ world, n: 2 }), await seedAnother({ world, n: 3 })];
    let steps: number[] = [];
    const holders = await mapsHolding({
      file: 'upgrading-store.service',
      ids,
      run: async () => {
        const answers = await Promise.all(ids.map((id) => world.upgrading.makeCurrent(id)));

        steps = answers.map((answer) => answer.steps);
      },
    });

    expect(steps).toEqual([3, 3, 3]);
    expect(holders.length).toBeGreaterThan(0);
    expect(holders.map((held) => held.size)).toEqual(holders.map(() => 0));
    expect(await world.upgrading.makeCurrent(ids[1] ?? world.id)).toMatchObject({
      steps: 0,
      current: true,
    });
  });
});

describe('makeCurrent on a store that runs no chain', () => {
  it('says nothing was done', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    expect(await world.store.makeCurrent()).toEqual({ from: 0, to: 0, steps: 0, current: true });
  });
});
