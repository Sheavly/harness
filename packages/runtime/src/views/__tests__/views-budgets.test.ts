import { describe, expect, it } from 'vitest';
import { MAX_VIEWS_PER_CONVERSATION } from '@sheavly/protocol/views/views.constants';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import {
  progressOps,
  putRequest,
  reopenedViewsWorld,
  viewEntriesOf,
  viewsWorld,
} from '../../testing/views-world.fake.js';
import { VIEW_COALESCE_MS } from '../views.constants.js';
import { entryCost, putBody } from '../views-entries.utils.js';
import { ViewBudgets } from '../views-budget.service.js';

const build = { by: 'extension', extension: 'build' } as const;
const git = { by: 'extension', extension: 'git' } as const;
const LIMITS = { ownerEntries: 5, ownerBytes: 1_000_000, ownerViews: 32 };

/** Puts the view `key` of `owner`, a window after the last, so each put is written. */
function putAfterWindow(params: {
  world: ReturnType<typeof viewsWorld>;
  owner: ViewOwner;
  key: string;
}) {
  params.world.clock.advance(VIEW_COALESCE_MS);

  return params.world.registry.put(putRequest({ owner: params.owner, key: params.key }));
}

/** Writes the whole entry budget of `build`, one view at a time. */
function spendEntryBudget(world: ReturnType<typeof viewsWorld>) {
  for (let written = 1; written <= LIMITS.ownerEntries; written += 1) {
    putAfterWindow({ world, owner: build, key: `view-${String(written)}` });
  }
}

describe('the entry budget of an owner', () => {
  it('admits exactly its limit of written entries and refuses the next, with the view as it was', async () => {
    const world = viewsWorld({ limits: LIMITS });

    for (let written = 1; written <= LIMITS.ownerEntries; written += 1) {
      expect(putAfterWindow({ world, owner: build, key: `view-${String(written)}` })).toEqual({
        ok: true,
      });
    }

    const refused = putAfterWindow({ world, owner: build, key: 'one-too-many' });

    expect(refused).toEqual({ ok: false, refusal: { code: 'budget_exceeded', path: '' } });
    expect(world.registry.patch({ owner: build, key: 'view-1', ops: progressOps(0.5) })).toEqual({
      ok: false,
      refusal: { code: 'budget_exceeded', path: '' },
    });

    const snapshot = await world.registry.snapshot();

    expect(snapshot.views.map(({ key }) => key)).toEqual([
      'view-1',
      'view-2',
      'view-3',
      'view-4',
      'view-5',
    ]);
    expect(shapeOf((await viewEntriesOf(world)).slice(1))).toHaveLength(LIMITS.ownerEntries);
  });

  it('is counted on written entries: many changes merged into one cost one', async () => {
    const world = viewsWorld({ limits: LIMITS });

    world.registry.put(putRequest());

    for (let change = 0; change < 500; change += 1) {
      expect(
        world.registry.patch({ owner: build, key: 'main', ops: progressOps(change / 1_000) }),
      ).toEqual({ ok: true });
    }

    world.clock.advance(VIEW_COALESCE_MS);

    expect((await viewEntriesOf(world)).length).toBe(1 + 2);
    expect(putAfterWindow({ world, owner: build, key: 'second' })).toEqual({ ok: true });
  });

  it('is each owner’s own: one owner spending its budget leaves another’s whole', () => {
    const world = viewsWorld({ limits: LIMITS });

    spendEntryBudget(world);

    expect(putAfterWindow({ world, owner: build, key: 'more' })).toMatchObject({ ok: false });
    expect(putAfterWindow({ world, owner: git, key: 'mine' })).toEqual({ ok: true });
    expect(putAfterWindow({ world, owner: { by: 'harness' }, key: 'mine' })).toEqual({ ok: true });
  });

  it('never refuses a removal, which still counts', async () => {
    const world = viewsWorld({ limits: LIMITS });

    spendEntryBudget(world);

    expect(world.registry.remove({ owner: build, key: 'view-1' })).toEqual({ ok: true });
    world.registry.removeOwner(build);

    const entries = await viewEntriesOf(world);

    expect(entries.filter(({ type }) => type === 'view_removed')).toHaveLength(5);
  });

  it('is kept across a reopen: a conversation cannot start over by being reopened', async () => {
    const first = viewsWorld({ limits: LIMITS });

    spendEntryBudget(first);

    await first.registry.stop();

    const second = await reopenedViewsWorld(first.store, LIMITS);

    expect(putAfterWindow({ world: second, owner: build, key: 'again' })).toMatchObject({
      ok: false,
      refusal: { code: 'budget_exceeded' },
    });
    expect(putAfterWindow({ world: second, owner: git, key: 'fresh' })).toEqual({ ok: true });
  });
});

describe('the byte budget of an owner', () => {
  it('refuses the entry that would pass it, and admits one that fits exactly', () => {
    // Keys of one length, so each put is the same number of bytes.
    const request = putRequest({ key: 'mai1' });
    const { root, ...header } = request;
    const cost = entryCost(putBody({ header, rev: 1, root }));
    const exact = viewsWorld({ limits: { ownerBytes: cost * 2 } });

    expect(exact.registry.put(request)).toEqual({ ok: true });
    expect(exact.registry.put(putRequest({ key: 'mai2' }))).toEqual({ ok: true });
    expect(exact.registry.put(putRequest({ key: 'mai3' }))).toMatchObject({
      ok: false,
      refusal: { code: 'budget_exceeded' },
    });

    const tight = viewsWorld({ limits: { ownerBytes: cost - 1 } });

    expect(tight.registry.put(request)).toMatchObject({
      ok: false,
      refusal: { code: 'budget_exceeded' },
    });
  });
});

describe('the number of live views', () => {
  it('is capped per owner, and a view of the same key updates instead of adding', async () => {
    const world = viewsWorld({ limits: { ownerViews: 3 } });

    for (const key of ['a', 'b', 'c']) {
      expect(world.registry.put(putRequest({ key }))).toEqual({ ok: true });
    }

    expect(world.registry.put(putRequest({ key: 'd' }))).toEqual({
      ok: false,
      refusal: { code: 'too_many_owner_views', path: 'key' },
    });
    expect(world.registry.put(putRequest({ key: 'a', surface: 'status' }))).toEqual({ ok: true });
    expect(world.registry.put(putRequest({ owner: git, key: 'd' }))).toEqual({ ok: true });

    world.registry.remove({ owner: build, key: 'a' });

    expect(world.registry.put(putRequest({ key: 'd' }))).toEqual({ ok: true });
  });

  it(`is capped per conversation at ${String(MAX_VIEWS_PER_CONVERSATION)}`, async () => {
    const world = viewsWorld({ limits: { ownerViews: 1_000 } });

    for (let index = 0; index < MAX_VIEWS_PER_CONVERSATION; index += 1) {
      expect(
        world.registry.put(putRequest({ key: `view-${String(index)}`, root: { type: 'divider' } })),
      ).toEqual({ ok: true });
    }

    expect(world.registry.put(putRequest({ key: 'over', root: { type: 'divider' } }))).toEqual({
      ok: false,
      refusal: { code: 'too_many_views', path: 'key' },
    });
    expect((await world.registry.snapshot()).views).toHaveLength(MAX_VIEWS_PER_CONVERSATION);
  });
});

describe('the budget ledger', () => {
  it('counts what was admitted, corrects it to what was written, and starts from what was stored', () => {
    const budgets = new ViewBudgets({
      limits: { ownerEntries: 2, ownerBytes: 100, ownerViews: 1 },
      spent: [{ owner: build, entries: 1, bytes: 40 }],
    });

    expect(budgets.spentBy(build)).toEqual({ entries: 1, bytes: 40 });
    expect(budgets.spentBy(git)).toEqual({ entries: 0, bytes: 0 });
    expect(budgets.admit({ owner: build, bytes: 70 })).toBe(false);
    expect(budgets.spentBy(build)).toEqual({ entries: 1, bytes: 40 });
    expect(budgets.admit({ owner: build, bytes: 60 })).toBe(true);
    budgets.settle({ owner: build, expected: 60, actual: 10 });
    expect(budgets.spentBy(build)).toEqual({ entries: 2, bytes: 50 });
    expect(budgets.admit({ owner: build, bytes: 1 })).toBe(false);
    budgets.spend({ owner: build, bytes: 5 });
    expect(budgets.spentBy(build)).toEqual({ entries: 3, bytes: 55 });
  });
});
