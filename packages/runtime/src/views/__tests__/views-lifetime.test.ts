import { describe, expect, it } from 'vitest';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import {
  parsedViewEntriesOf,
  progressOps,
  putRequest,
  viewEntriesOf,
  viewsWorld,
} from '../../testing/views-world.fake.js';

const build = { by: 'extension', extension: 'build' } as const;
const git = { by: 'extension', extension: 'git' } as const;

const notification = (overrides: Record<string, unknown> = {}) =>
  putRequest({
    key: 'done',
    surface: 'notification',
    title: 'Build finished',
    ttl: 5_000,
    ...overrides,
  } as never);

describe('a notification view', () => {
  it('is removed with `expired` after its ttl, and not before', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(notification());
    clock.advance(4_999);

    expect((await registry.snapshot()).views).toHaveLength(1);

    clock.advance(1);

    const entries = await parsedViewEntriesOf({ registry, store });

    expect(shapeOf(entries)).toEqual(['opened s0', 'view_put s1', 'view_removed s2']);
    expect(entries[2]).toMatchObject({ reason: 'expired', key: 'done', owner: build });
    expect((await registry.snapshot()).views).toEqual([]);
    expect(clock.waiting).toBe(0);
  });

  it('writes what it was owed before it expires, so its final state is in the log', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(notification());
    registry.patch({ owner: build, key: 'done', ops: progressOps(0.9) });
    clock.advance(5_000);

    expect(shapeOf(await viewEntriesOf({ registry, store }))).toEqual([
      'opened s0',
      'view_put s1',
      'view_patch s2',
      'view_removed s3',
    ]);
  });

  it('lives its ttl again when it is put again, and a patch does not extend it', async () => {
    const { registry, clock } = viewsWorld();

    registry.put(notification());
    clock.advance(3_000);
    registry.patch({ owner: build, key: 'done', ops: progressOps(0.5) });
    clock.advance(1_999);

    expect((await registry.snapshot()).views).toHaveLength(1);

    clock.advance(1);

    expect((await registry.snapshot()).views).toHaveLength(0);

    registry.put(notification());
    clock.advance(3_000);
    registry.put(notification({ ttl: 5_000 }));
    clock.advance(4_999);

    expect((await registry.snapshot()).views).toHaveLength(1);

    clock.advance(1);

    expect((await registry.snapshot()).views).toHaveLength(0);
  });

  it('is not removed a second time when its owner removed it before the ttl', async () => {
    const { registry, store, clock } = viewsWorld();

    registry.put(notification());
    registry.remove({ owner: build, key: 'done' });
    clock.advance(60_000);

    const removals = (await viewEntriesOf({ registry, store })).filter(
      ({ type }) => type === 'view_removed',
    );

    expect(removals).toHaveLength(1);
  });

  it('is the only kind of view a ttl applies to: a view put without one stays', async () => {
    const { registry, clock } = viewsWorld();

    registry.put(putRequest());
    registry.put(putRequest({ key: 'no-ttl', surface: 'notification', title: 'No ttl' }));
    clock.advance(600_000);

    expect((await registry.snapshot()).views.map(({ key }) => key)).toEqual(['main', 'no-ttl']);
  });
});

describe('the end of an owner or of the conversation', () => {
  it('removes every view of an owner that stopped, with `owner-stopped`, and no other owner’s', async () => {
    const { registry, store } = viewsWorld();

    registry.put(putRequest({ key: 'a' }));
    registry.put(putRequest({ key: 'b' }));
    registry.put(putRequest({ owner: git, key: 'c' }));
    registry.removeOwner(build);

    const entries = await parsedViewEntriesOf({ registry, store });
    const removals = entries.filter(({ type }) => type === 'view_removed');

    expect(removals.map((entry) => 'reason' in entry && entry.reason)).toEqual([
      'owner-stopped',
      'owner-stopped',
    ]);
    expect((await registry.snapshot()).views.map(({ key }) => key)).toEqual(['c']);
  });

  it('removes every view with `conversation-closed` when asked to', async () => {
    const { registry, store } = viewsWorld();

    registry.put(putRequest({ key: 'a' }));
    registry.put(putRequest({ owner: git, key: 'c' }));
    registry.removeAll();

    const entries = await parsedViewEntriesOf({ registry, store });

    expect(entries.slice(-2).map((entry) => 'reason' in entry && entry.reason)).toEqual([
      'conversation-closed',
      'conversation-closed',
    ]);
    expect((await registry.snapshot()).views).toEqual([]);
  });

  it('keeps the views when the conversation is only closed, so a reopen shows what it showed', async () => {
    const { registry, store } = viewsWorld();

    registry.put(putRequest());
    await registry.stop();

    expect((await viewEntriesOf({ registry, store })).map(({ type }) => type)).toEqual([
      'opened',
      'view_put',
    ]);
    expect((await registry.snapshot()).views).toHaveLength(1);
  });
});
