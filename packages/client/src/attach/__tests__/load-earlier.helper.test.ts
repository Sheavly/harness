import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { historyPageSchema } from '@sheavly/protocol/subscription/history-page.validator';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';
import { agentOpened, agentUpdated } from '../../testing/frames.fake.js';
import { loadEarlier } from '../load-earlier.helper.js';
import { earlierCursorsOf, entryOf } from '../attach.utils.js';

const ID = conversationIdSchema.parse('3b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a99');
const signal = new AbortController().signal;

/** Entry `n` of `name`'s channel: the first is its `opened`, the rest `updated`. */
const entryAt = (params: { name: string; n: number }) =>
  params.n === 0 ? agentOpened(params.name) : agentUpdated(params);

/**
 * The server's answer to a page before `before` on `channel`: the `limit` entries just before it.
 * `atOf` says when each happened, where a test needs channels that are not in step; the frames
 * fake otherwise says `n`.
 */
function pageBefore(
  params: { channel: string; before: string; limit: number },
  atOf?: (channel: string, n: number) => number,
) {
  const end = Number(params.before.slice(1));
  const first = Math.max(0, end - params.limit);
  const entries = Array.from({ length: end - first }, (_unused, index) => {
    const n = first + index;

    return {
      ...entryAt({ name: params.channel, n }),
      ...(atOf && { at: atOf(params.channel, n) }),
    };
  });

  return historyPageSchema.parse({ entries });
}

const load = (params: {
  server: ReturnType<typeof fakeServer>;
  earlier: Map<string, string>;
  limit?: number;
}) =>
  loadEarlier({
    client: clientOn(params.server),
    id: ID,
    earlier: params.earlier,
    tree: emptyTree(),
    ...(params.limit !== undefined && { limit: params.limit }),
    signal,
  });

const cursorsOf = (loaded: Awaited<ReturnType<typeof load>>) =>
  loaded.entries.map(({ entry }) => entry.cursor);

describe('loadEarlier', () => {
  it('reads the page before the first entry held, oldest first, and says where to read on from', async () => {
    const server = fakeServer({ queryHistoryPage: ({ body }) => pageBefore(body as never) });
    const loaded = await load({ server, earlier: new Map([['main', 's10']]), limit: 4 });

    expect(cursorsOf(loaded)).toEqual(['s6', 's7', 's8', 's9']);
    expect([...loaded.earlier]).toEqual([['main', 's6']]);
    expect(server.calls.map(({ call }) => call.body)).toEqual([
      { channel: 'main', before: 's10', limit: 4 },
    ]);
  });

  it('is done when a page reaches the first entry, so nothing is asked for twice', async () => {
    const server = fakeServer({ queryHistoryPage: ({ body }) => pageBefore(body as never) });
    const loaded = await load({ server, earlier: new Map([['main', 's3']]), limit: 50 });

    expect(cursorsOf(loaded)).toEqual(['s0', 's1', 's2']);
    expect(loaded.earlier.size).toBe(0);
  });

  it('asks again with a quarter as many entries when a page is over what a request may read', async () => {
    let refused = 2;
    const server = fakeServer({
      queryHistoryPage: ({ body }) => {
        if (refused > 0) {
          refused -= 1;

          return { refuse: { status: 400, code: 'bad_request' } };
        }

        return pageBefore(body as never);
      },
    });
    const loaded = await load({ server, earlier: new Map([['main', 's900']]), limit: 200 });

    expect(server.calls.map(({ call }) => (call.body as { limit: number }).limit)).toEqual([
      200, 50, 12,
    ]);
    expect(loaded.entries).toHaveLength(12);
  });

  it('throws the refusal of a page of one entry, and any other refusal at once', async () => {
    const tooLarge = fakeServer({
      queryHistoryPage: () => ({ refuse: { status: 400, code: 'bad_request' } }),
    });
    const gone = fakeServer({
      queryHistoryPage: () => ({ refuse: { status: 404, code: 'not_found' } }),
    });

    await expect(
      load({ server: tooLarge, earlier: new Map([['main', 's9']]), limit: 4 }),
    ).rejects.toMatchObject({ code: 'bad_request' });
    expect(tooLarge.calls.map(({ call }) => (call.body as { limit: number }).limit)).toEqual([
      4, 1,
    ]);
    await expect(
      load({ server: gone, earlier: new Map([['main', 's9']]), limit: 4 }),
    ).rejects.toMatchObject({ code: 'not_found' });
    expect(gone.calls).toHaveLength(1);
  });

  it('is stopped by an abort before it asks for the next channel', async () => {
    const stopped = new AbortController();

    stopped.abort(new Error('left'));

    await expect(
      loadEarlier({
        client: clientOn(fakeServer({})),
        id: ID,
        earlier: new Map([['main', 's9']]),
        tree: emptyTree(),
        signal: stopped.signal,
      }),
    ).rejects.toThrow('left');
  });

  it('asks for no further channel once the reader has left in the middle of a call', async () => {
    const leaving = new AbortController();
    const server = fakeServer({
      queryHistoryPage: ({ body }) => {
        // The reader leaves while the first channel's page is answered.
        leaving.abort(new Error('left'));

        return pageBefore(body as never);
      },
    });

    await expect(
      loadEarlier({
        client: clientOn(server),
        id: ID,
        earlier: new Map([
          ['main', 's9'],
          ['helper', 's9'],
        ]),
        tree: emptyTree(),
        signal: leaving.signal,
      }),
    ).rejects.toBeDefined();
    expect(server.calls.map(({ call }) => (call.body as { channel: string }).channel)).toEqual([
      'main',
    ]);
  });

  it('never draws an entry newer than one a later call can still bring, whatever each channel’s pace', async () => {
    // `busy` has everything recent, `quiet` is spread over a long time: the quiet channel's first
    // page reaches much further back than the busy one's.
    const atOf = (channel: string, n: number) => (channel === 'busy' ? 1_000 + n : n * 10);
    const server = fakeServer({
      queryHistoryPage: ({ body }) => pageBefore(body as never, atOf),
    });
    let earlier: ReadonlyMap<string, string> = new Map([
      ['busy', 's10'],
      ['quiet', 's10'],
    ]);
    const calls: { at: number[]; cursors: string[] }[] = [];

    for (let call = 0; earlier.size > 0 && call < 20; call += 1) {
      const loaded = await load({ server, earlier: new Map(earlier), limit: 3 });

      calls.push({
        at: loaded.entries.map(({ entry }) => entry.at),
        cursors: loaded.entries.map(({ entry }) => `${entry.channel}:${entry.cursor}`),
      });
      earlier = loaded.earlier;
    }

    expect(earlier.size).toBe(0);
    // Every entry came once, and each call's entries are in the order they happened.
    const drawn = calls.flatMap(({ cursors }) => cursors);

    expect(drawn).toHaveLength(20);
    expect(new Set(drawn).size).toBe(20);

    for (const { at } of calls) expect(at).toEqual(at.toSorted((a, b) => a - b));

    // And a later call is all older than the one before it: nothing drawn is out of place.
    for (const [index, later] of calls.slice(1).entries()) {
      const before = calls[index];

      expect(Math.max(...later.at)).toBeLessThanOrEqual(Math.min(...(before?.at ?? [])));
    }
  });
});

describe('earlierCursorsOf', () => {
  it('keeps the lowest cursor of each channel that has entries before it, and none that starts at 0', () => {
    const entries = [
      entryAt({ name: 'main', n: 7 }),
      entryAt({ name: 'main', n: 5 }),
      entryAt({ name: 'helper', n: 0 }),
    ].flatMap((frame) => entryOf(frame) ?? []);

    expect([...earlierCursorsOf(entries)]).toEqual([['main', 's5']]);
  });
});
