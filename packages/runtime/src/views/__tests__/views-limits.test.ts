import { describe, expect, it } from 'vitest';
import { StoreError } from '@sheavly/core/errors/store.errors';
import { MAX_CHANNEL_ENTRY_CHARS } from '@sheavly/protocol/channel/channel.constants';
import { VIEW_PUT_MARGIN_CHARS } from '@sheavly/protocol/views/views.constants';
import { viewPutEntryChars } from '@sheavly/protocol/views/views.utils';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { shapeOf } from '../../testing/stored-channels.fake.js';
import { conversationId } from '../../testing/stored-conversation.fake.js';
import {
  progressOps,
  putRequest,
  viewEntriesOf,
  viewsWorld,
} from '../../testing/views-world.fake.js';
import { VIEW_COALESCE_MS } from '../views.constants.js';
import type { ViewPutRequest } from '../views.types.js';
import { ViewsRegistry } from '../views-registry.service.js';

const build = { by: 'extension', extension: 'build' } as const;
const other = { by: 'extension', extension: 'git' } as const;
const LIMIT = MAX_CHANNEL_ENTRY_CHARS - VIEW_PUT_MARGIN_CHARS;
const DATA = { note: 'y'.repeat(16_300) };

/** A root of about `length` characters of code, in two parts since one may hold at most 48,000. */
const codeRoot = (length: number) => ({
  type: 'stack',
  id: 'root',
  children: [
    { type: 'code', text: 'x'.repeat(Math.floor(length / 2)) },
    { type: 'code', text: 'x'.repeat(length - Math.floor(length / 2)) },
  ],
});

/** The size of the put of `root` under `request`'s header, at the widest stamp. */
function charsOf(params: { request: ViewPutRequest; root: unknown }) {
  const { root: _root, ...header } = params.request;

  return viewPutEntryChars({ header, root: params.root });
}

/** A root whose put, under `request`'s header, is exactly `LIMIT + beyond` characters. */
function rootAtLimit(params: { request: ViewPutRequest; beyond: number }) {
  const { request, beyond } = params;

  return codeRoot(LIMIT + beyond - charsOf({ request, root: codeRoot(0) }));
}

function deepArray(depth: number): unknown {
  let nested: unknown = 1;

  for (let level = 0; level < depth; level += 1) nested = [nested];

  return nested;
}

describe('a put whose entry would pass the most a channel stores', () => {
  it('is admitted at the limit and refused one character over, with nothing written', async () => {
    const request = putRequest({ data: DATA });
    const atLimit = rootAtLimit({ request, beyond: 0 });
    const over = rootAtLimit({ request, beyond: 1 });

    expect(charsOf({ request, root: atLimit })).toBe(LIMIT);
    expect(charsOf({ request, root: over })).toBe(LIMIT + 1);

    const refusedWorld = viewsWorld();

    expect(refusedWorld.registry.put({ ...request, root: over })).toEqual({
      ok: false,
      refusal: { code: 'invalid_view', path: '', issues: [{ path: 'root', code: 'too_big' }] },
    });
    expect(shapeOf(await viewEntriesOf(refusedWorld))).toEqual(['opened s0']);

    const admittedWorld = viewsWorld();

    expect(admittedWorld.registry.put({ ...request, root: atLimit })).toEqual({ ok: true });

    const [, written] = await viewEntriesOf(admittedWorld);

    expect(JSON.stringify(written).length).toBeLessThanOrEqual(MAX_CHANNEL_ENTRY_CHARS);
    expect(admittedWorld.failures).toEqual([]);
  });

  it('is refused for a root of 48 KiB and data of 16 KiB, which no one part alone exceeds, and the channel stays open', async () => {
    const world = viewsWorld();
    const result = world.registry.put(
      putRequest({ data: { note: 'y'.repeat(16_370) }, root: codeRoot(49_000) }),
    );

    expect(result).toMatchObject({ ok: false, refusal: { issues: [{ code: 'too_big' }] } });
    expect(world.registry.put(putRequest({ owner: other }))).toEqual({ ok: true });

    await world.registry.flush();

    expect(world.failures).toEqual([]);
    expect(world.registry.writing()).toBe(true);
    expect(shapeOf(await viewEntriesOf(world))).toEqual(['opened s0', 'view_put s1']);
  });
});

describe('a patch that makes a view too large to be written whole', () => {
  it('is refused at admission, though the patch itself is small, and the view and channel stay as they were', async () => {
    const world = viewsWorld();
    const request = putRequest({ data: DATA });

    expect(world.registry.put(request)).toEqual({ ok: true });

    const patch = world.registry.patch({
      owner: build,
      key: 'main',
      ops: [{ op: 'replace', id: 'root', with: rootAtLimit({ request, beyond: 1 }) }],
    });

    expect(patch).toEqual({
      ok: false,
      refusal: { code: 'invalid_view', path: '', issues: [{ path: 'root', code: 'too_big' }] },
    });

    world.clock.advance(VIEW_COALESCE_MS);

    expect(world.registry.put(putRequest({ owner: other }))).toEqual({ ok: true });
    expect(shapeOf(await viewEntriesOf(world))).toEqual([
      'opened s0',
      'view_put s1',
      'view_put s2',
    ]);
    expect(world.failures).toEqual([]);
    expect(JSON.stringify((await world.registry.snapshot()).views[0]?.root)).toContain('starting');
  });

  it('is written as a put that fits when its view is at the limit', async () => {
    const world = viewsWorld();
    const request = putRequest({ data: DATA });

    world.registry.put(request);
    world.registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) });

    expect(
      world.registry.patch({
        owner: build,
        key: 'main',
        ops: [{ op: 'replace', id: 'root', with: rootAtLimit({ request, beyond: 0 }) }],
      }),
    ).toEqual({ ok: true });

    world.clock.advance(VIEW_COALESCE_MS);

    const entries = await viewEntriesOf(world);

    expect(shapeOf(entries)).toEqual(['opened s0', 'view_put s1', 'view_put s2']);
    expect(JSON.stringify(entries[2]).length).toBeLessThanOrEqual(MAX_CHANNEL_ENTRY_CHARS);
    expect(world.failures).toEqual([]);
    expect(world.registry.writing()).toBe(true);
  });
});

describe('a view whose data is nested deeper than a parse could take', () => {
  it.each([2_000, 100_000])(
    'is refused as too big at %s levels, without throwing, and writes nothing',
    async (depth) => {
      const world = viewsWorld();
      const result = world.registry.put(
        putRequest({ data: deepArray(depth) as NonNullable<ViewPutRequest['data']> }),
      );

      expect(!result.ok && result.refusal.code).toBe('invalid_view');
      expect(!result.ok && result.refusal.issues).toContainEqual({ path: 'data', code: 'too_big' });
      expect(shapeOf(await viewEntriesOf(world))).toEqual(['opened s0']);
    },
  );
});

describe('a snapshot', () => {
  it('is a copy: changing it changes neither the next snapshot nor what the registry holds', async () => {
    const world = viewsWorld();

    world.registry.put(putRequest());

    const first = await world.registry.snapshot();
    const before = structuredClone(first);
    const [view] = first.views;

    first.views.push(structuredClone(view!));
    if (view?.root.type === 'stack') view.root.children.length = 0;
    if (view) view.rev = 99;

    expect(await world.registry.snapshot()).toEqual(before);

    world.clock.advance(VIEW_COALESCE_MS);
    world.registry.patch({ owner: build, key: 'main', ops: progressOps(0.5) });

    const next = await world.registry.snapshot();

    expect(next.views).toHaveLength(1);
    expect(next.views[0]?.rev).toBe(2);
  });

  it('writes nothing when no view is owed a change', async () => {
    const world = viewsWorld();

    world.registry.put(putRequest());
    world.clock.advance(VIEW_COALESCE_MS);
    await world.registry.snapshot();
    await world.registry.snapshot();

    expect(shapeOf(await viewEntriesOf(world))).toEqual(['opened s0', 'view_put s1']);
  });

  it('writes one entry for a view that is owed changes, however many it is owed', async () => {
    const world = viewsWorld();

    world.registry.put(putRequest());
    world.registry.patch({ owner: build, key: 'main', ops: progressOps(0.1) });
    world.registry.patch({ owner: build, key: 'main', ops: progressOps(0.2) });
    await world.registry.snapshot();
    await world.registry.snapshot();

    expect(shapeOf(await viewEntriesOf(world))).toEqual([
      'opened s0',
      'view_put s1',
      'view_patch s2',
    ]);
  });
});

describe('a revision', () => {
  it.each([2 ** 53, 1.5, Number.NaN, -1, 0, 7])(
    'is the registry’s own: a put that carries %s still gets revision 1',
    async (rev) => {
      const world = viewsWorld();

      expect(world.registry.put({ ...putRequest(), rev } as never)).toEqual({ ok: true });
      expect((await world.registry.snapshot()).views[0]?.rev).toBe(1);
    },
  );
});

describe('a stored view whose revisions are not the ones a registry writes', () => {
  const opened = {
    channel: 'views',
    cursor: 's0',
    at: 1,
    order: 0,
    type: 'opened',
    catalogue: { major: 1, minor: 0 },
  };
  const put = (rev: unknown, position: number) => ({
    channel: 'views',
    cursor: `s${String(position)}`,
    at: 1 + position,
    order: position,
    type: 'view_put',
    owner: build,
    key: 'main',
    surface: 'status',
    rev,
    root: { type: 'divider' },
  });
  const patch = (rev: unknown, position: number) => ({
    channel: 'views',
    cursor: `s${String(position)}`,
    at: 1 + position,
    type: 'view_patch',
    owner: build,
    key: 'main',
    rev,
    ops: [{ op: 'remove', id: 'missing' }],
  });

  it.each([
    ['2 ** 53', [put(2 ** 53, 1)]],
    ['a float', [put(1.5, 1)]],
    ['zero', [put(0, 1)]],
    ['negative', [put(-1, 1)]],
    ['a repeat', [put(1, 1), put(1, 2)]],
    ['a gap', [put(1, 1), patch(3, 2)]],
  ])('is not gone on from: %s', async (_name, lines) => {
    const store = new MemoryConversationStore();
    const log = store.channel({ id: conversationId, channel: 'views' });

    for (const line of [opened, ...lines]) await log.append(line);

    const resumed = await ViewsRegistry.readStored({ store, id: conversationId });

    expect(resumed && 'failure' in resumed && resumed.failure).toBeInstanceOf(StoreError);
  });
});
