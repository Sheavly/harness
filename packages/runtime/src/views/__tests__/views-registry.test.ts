import { describe, expect, it } from 'vitest';
import { applyViewEntry, emptyViews } from '@sheavly/protocol/views/views.utils';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import {
  parsedViewEntriesOf,
  progressOps,
  putRequest,
  viewEntriesOf,
  viewsWorld,
} from '../../testing/views-world.fake.js';

const build = { by: 'extension', extension: 'build' } as const;

/** A world whose view `main` was put, then patched to `value`, each in a window of its own. */
function putThenPatched(value: number) {
  const world = viewsWorld();

  world.registry.put(putRequest());
  world.clock.advance(100);
  world.registry.patch({ owner: build, key: 'main', ops: progressOps(value) });
  world.clock.advance(100);

  return world;
}

describe('a conversation’s views channel', () => {
  it('opens with the catalogue version, then writes a view as it is put, with its order', async () => {
    const { registry, store, clock } = viewsWorld();

    expect(registry.put(putRequest())).toEqual({ ok: true });

    const entries = await parsedViewEntriesOf({ registry, store });

    expect(entries[0]).toMatchObject({ type: 'opened', catalogue: { major: 1, minor: 0 } });
    expect(entries[1]).toMatchObject({ type: 'view_put', key: 'main', rev: 1, owner: build });
    expect(entries[1]).toMatchObject({ order: 1 });
    expect(clock.waiting).toBeGreaterThan(0);
  });

  it('keeps the whole view in the snapshot, placed where it was first put', async () => {
    const { registry } = viewsWorld();

    registry.put(putRequest({ key: 'first' }));
    registry.put(putRequest({ key: 'second' }));
    registry.put(putRequest({ key: 'first', surface: 'status' }));

    const snapshot = await registry.snapshot();

    expect(snapshot.type).toBe('snapshot');
    expect(snapshot).toMatchObject({ channel: 'views' });
    expect('views' in snapshot && snapshot.views.map(({ key, rev }) => [key, rev])).toEqual([
      ['first', 2],
      ['second', 1],
    ]);
    expect('views' in snapshot && snapshot.views[0]?.placedAt).toBeLessThan(
      'views' in snapshot ? (snapshot.views[1]?.placedAt ?? 0) : 0,
    );
  });

  it('numbers its entries with no gap and stamps each with the conversation’s write order', async () => {
    const { registry, store } = putThenPatched(0.5);

    registry.remove({ owner: build, key: 'main' });

    const entries = await viewEntriesOf({ registry, store });

    expect(shapeOf(entries)).toEqual([
      'opened s0',
      'view_put s1',
      'view_patch s2',
      'view_removed s3',
    ]);
    expect(entries.map((entry) => entry.order)).toEqual([0, 1, 2, 3]);
  });

  it('writes entries a client folds to the snapshot’s own views', async () => {
    const { registry, store } = putThenPatched(0.25);

    registry.put(putRequest({ key: 'other' }));

    const snapshot = await registry.snapshot();
    const folded = (await parsedViewEntriesOf({ registry, store })).reduce((views, entry) => {
      const result = applyViewEntry({ views, entry });

      if (!result.ok) throw new Error(`the fold refused ${entry.type}: ${result.refusal.code}`);

      return result.views;
    }, emptyViews());

    expect('views' in snapshot && snapshot.views).toEqual(folded.views);
  });

  it('records the owner it is given: an extension’s, or the harness’s', async () => {
    const { registry } = viewsWorld();

    expect(registry.put(putRequest({ owner: { by: 'harness' } }))).toEqual({ ok: true });
    expect(registry.put(putRequest())).toEqual({ ok: true });

    const snapshot = await registry.snapshot();

    expect('views' in snapshot && snapshot.views.map(({ owner }) => owner.by)).toEqual([
      'harness',
      'extension',
    ]);
  });
});

describe('a change that breaks a rule', () => {
  it('is refused with codes and paths, writes nothing and leaves the view as it was', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(putRequest());
    clock.advance(100);

    const before = (await viewEntriesOf({ registry, store })).length;
    const unknownComponent = registry.put(
      putRequest({ root: { type: 'stack', children: [{ type: 'markdown', content: 'SECRET' }] } }),
    );
    const duplicateId = registry.patch({
      owner: build,
      key: 'main',
      ops: [{ op: 'append', id: 'root', items: [{ type: 'text', id: 'bar', content: 'SECRET' }] }],
    });
    const noSuchId = registry.patch({
      owner: build,
      key: 'main',
      ops: [{ op: 'remove', id: 'missing' }],
    });

    expect(unknownComponent).toMatchObject({
      ok: false,
      refusal: { code: 'invalid_view', issues: [{ code: 'unknown_component' }] },
    });
    expect(duplicateId).toMatchObject({
      ok: false,
      refusal: { code: 'invalid_view', issues: [{ code: 'duplicate_id' }] },
    });
    expect(noSuchId).toEqual({ ok: false, refusal: { code: 'unknown_id', path: 'ops.0' } });
    expect(JSON.stringify([unknownComponent, duplicateId, noSuchId])).not.toContain('SECRET');

    clock.advance(1_000);

    expect((await viewEntriesOf({ registry, store })).length).toBe(before);

    const snapshot = await registry.snapshot();

    expect('views' in snapshot && snapshot.views[0]).toMatchObject({ rev: 1 });
    expect(JSON.stringify(snapshot)).toContain('starting');
  });

  it('is refused when a patch brings a component of a type this version does not know', () => {
    const { registry } = viewsWorld();

    registry.put(putRequest());

    const replaced = registry.patch({
      owner: build,
      key: 'main',
      ops: [{ op: 'append', id: 'root', items: [{ type: 'markdown', id: 'md', content: 'x' }] }],
    });

    expect(replaced).toMatchObject({
      ok: false,
      refusal: { code: 'invalid_view', issues: [{ code: 'unknown_component' }] },
    });
  });

  it('is refused when it names a view the owner does not have, or one that is another owner’s', async () => {
    const { registry } = viewsWorld();

    registry.put(putRequest());

    expect(registry.patch({ owner: build, key: 'nope', ops: progressOps(1) })).toEqual({
      ok: false,
      refusal: { code: 'unknown_view', path: 'key' },
    });
    expect(registry.patch({ owner: { by: 'harness' }, key: 'main', ops: progressOps(1) })).toEqual({
      ok: false,
      refusal: { code: 'unknown_view', path: 'key' },
    });
    expect(registry.remove({ owner: { by: 'harness' }, key: 'main' })).toMatchObject({ ok: false });
  });

  it.each([
    ['a panel without a title', { surface: 'panel' }],
    ['a ttl on a view that is not a notification', { ttl: 5_000 }],
    ['a notification ttl out of range', { surface: 'notification', title: 'T', ttl: 10 }],
    ['an owner that is not one', { owner: { by: 'user' } }],
  ])('refuses %s', (_name, overrides) => {
    const { registry } = viewsWorld();
    const result = registry.put(putRequest(overrides as never));

    expect(result).toMatchObject({ ok: false, refusal: { code: 'invalid_view' } });
  });

  it('refuses a put over the size of a view', () => {
    const { registry } = viewsWorld();
    const big = { type: 'code', text: 'x'.repeat(48_000) };
    const root = { type: 'stack', children: [big, { type: 'code', text: 'y'.repeat(2_000) }] };

    expect(registry.put(putRequest({ root }))).toMatchObject({
      ok: false,
      refusal: { code: 'invalid_view', issues: [{ code: 'too_big' }] },
    });
  });
});

describe('a root nested deeper than the stack allows', () => {
  it('is refused as too big, without throwing, and writes nothing', async () => {
    const { registry, store } = viewsWorld();
    let nested: unknown = { type: 'text', content: 'x' };

    for (let level = 0; level < 20_000; level += 1) nested = { type: 'stack', children: [nested] };

    expect(registry.put(putRequest({ root: nested }))).toMatchObject({
      ok: false,
      refusal: { code: 'invalid_view', issues: [{ code: 'too_big' }] },
    });
    expect(shapeOf(await viewEntriesOf({ registry, store }))).toEqual(['opened s0']);
  });
});

describe('a registry that has stopped', () => {
  it('refuses every change, and keeps what it held in its snapshot', async () => {
    const { registry } = viewsWorld();

    registry.put(putRequest());
    await registry.stop();

    expect(registry.put(putRequest({ key: 'late' }))).toEqual({
      ok: false,
      refusal: { code: 'channel_closed', path: '' },
    });
    expect(registry.patch({ owner: build, key: 'main', ops: progressOps(1) })).toMatchObject({
      ok: false,
      refusal: { code: 'channel_closed' },
    });

    const snapshot = await registry.snapshot();

    expect('views' in snapshot && snapshot.views).toHaveLength(1);
  });
});
