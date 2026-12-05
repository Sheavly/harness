import { describe, expect, it } from 'vitest';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import {
  parsedViewEntriesOf,
  progressOps,
  putRequest,
  viewEntriesOf,
  viewsWorld,
} from '../../testing/views-world.fake.js';
import { VIEW_COALESCE_MS } from '../views.constants.js';

const build = { by: 'extension', extension: 'build' } as const;

/** The entries of the views channel that are about a view, not the channel's own opening. */
async function viewEntries(world: Pick<ReturnType<typeof viewsWorld>, 'store' | 'registry'>) {
  return (await viewEntriesOf(world)).filter(({ type }) => type !== 'opened');
}

/** A world in which the view `main` was just put: written at once, with its window open. */
function withView() {
  const world = viewsWorld();

  world.registry.put(putRequest());

  return world;
}

describe('changes to one view', () => {
  it('are written at most once per window: 1,000 changes in a second write at most 10 entries, and the snapshot shows the last state', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(putRequest());

    for (let change = 1; change <= 1_000; change += 1) {
      expect(
        registry.patch({ owner: build, key: 'main', ops: progressOps(change / 1_000) }),
      ).toEqual({ ok: true });

      // One change per millisecond: the last is at 999 ms, still inside the second.
      if (change < 1_000) clock.advance(1);
    }

    expect(clock.now).toBe(999);

    const written = await viewEntries({ registry, store });

    expect(written.length).toBeLessThanOrEqual(10);

    const snapshot = await registry.snapshot();

    expect(JSON.stringify(snapshot)).toContain('"value":1');
  });

  it('write the first change at once, and the rest at the end of the window', async () => {
    const { registry, store, clock } = withView();

    registry.patch({ owner: build, key: 'main', ops: progressOps(0.1) });
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.2) });

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual(['view_put s1']);

    clock.advance(VIEW_COALESCE_MS - 1);

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual(['view_put s1']);

    clock.advance(1);

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual([
      'view_put s1',
      'view_patch s2',
    ]);
  });

  it('merge consecutive patches into one patch, whose operations apply in order', async () => {
    const { registry, store, clock } = withView();

    for (const value of [0.1, 0.2, 0.3]) {
      registry.patch({ owner: build, key: 'main', ops: progressOps(value) });
    }

    clock.advance(VIEW_COALESCE_MS);

    const entries = await parsedViewEntriesOf({ registry, store });
    const patch = entries.find(({ type }) => type === 'view_patch');

    expect(patch).toMatchObject({ rev: 2 });
    expect(patch && 'ops' in patch && patch.ops).toHaveLength(3);
  });

  it('become a put when the merge is as large as the view, and the put holds the latest state', async () => {
    const { registry, store, clock } = withView();

    for (let change = 0; change < 12; change += 1) {
      registry.patch({ owner: build, key: 'main', ops: progressOps(change / 100) });
    }

    clock.advance(VIEW_COALESCE_MS);

    const entries = await parsedViewEntriesOf({ registry, store });

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual(['view_put s1', 'view_put s2']);
    expect(JSON.stringify(entries[2])).toContain('"value":0.11');
  });

  it('a put in the window stands in for what came before it, and a patch after it joins it', async () => {
    const { registry, store, clock } = withView();

    registry.patch({ owner: build, key: 'main', ops: progressOps(0.1) });
    registry.put(putRequest({ surface: 'status' }));
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.9) });
    clock.advance(VIEW_COALESCE_MS);

    const entries = await parsedViewEntriesOf({ registry, store });

    expect(shapeOf(entries)).toEqual(['opened s0', 'view_put s1', 'view_put s2']);
    expect(entries[2]).toMatchObject({ surface: 'status', rev: 2 });
    expect(JSON.stringify(entries[2])).toContain('"value":0.9');
  });

  it('write nothing more once their window has ended with nothing owed, and the next change is written at once', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(putRequest());
    clock.advance(10_000);
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) });

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual([
      'view_put s1',
      'view_patch s2',
    ]);
    expect(clock.waiting).toBe(1);
  });

  it('are returned from at once: the registry never waits for a write', () => {
    const { registry } = viewsWorld();

    expect(registry.put(putRequest())).toEqual({ ok: true });
    expect(registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) })).toEqual({
      ok: true,
    });
  });
});

describe('views are coalesced each on its own', () => {
  it('a busy view does not hold another back', async () => {
    const { registry, store } = viewsWorld();

    registry.put(putRequest({ key: 'busy' }));
    registry.put(putRequest({ key: 'quiet' }));
    registry.patch({ owner: build, key: 'busy', ops: progressOps(0.5) });

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual(['view_put s1', 'view_put s2']);
  });
});

describe('a view that is removed or whose registry stops', () => {
  it('writes what it is owed first, then the removal, and drops its window', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(putRequest());
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.7) });
    registry.remove({ owner: build, key: 'main' });

    const entries = await parsedViewEntriesOf({ registry, store });

    expect(shapeOf(entries)).toEqual([
      'opened s0',
      'view_put s1',
      'view_patch s2',
      'view_removed s3',
    ]);
    expect(entries[3]).toMatchObject({ reason: 'removed' });
    expect(clock.waiting).toBe(0);

    clock.advance(1_000);

    expect((await viewEntries({ registry, store })).length).toBe(3);
  });

  it('writes the final state of every view before it stops, and no timer is left', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(putRequest({ key: 'a' }));
    registry.patch({ owner: build, key: 'a', ops: progressOps(0.3) });
    registry.put(putRequest({ key: 'b' }));
    await registry.stop();

    expect(clock.waiting).toBe(0);
    // `b` is new, so it is written at once; `a`’s patch, owed, is written as the registry stops.
    expect(shapeOf(await viewEntries({ registry, store }))).toEqual([
      'view_put s1',
      'view_put s2',
      'view_patch s3',
    ]);
  });

  it('a snapshot writes what is owed and the window starts again, so it never beats one entry per window', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(putRequest());
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.4) });
    clock.advance(40);
    await registry.snapshot();
    registry.patch({ owner: build, key: 'main', ops: progressOps(0.6) });
    clock.advance(VIEW_COALESCE_MS - 1);

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual([
      'view_put s1',
      'view_patch s2',
    ]);

    clock.advance(1);

    expect(shapeOf(await viewEntries({ registry, store }))).toEqual([
      'view_put s1',
      'view_patch s2',
      'view_patch s3',
    ]);
  });
});
