import { describe, expect, it } from 'vitest';
import type { ChannelEntry, ChannelLog } from '@sheavly/core/store/store.types';
import { HeldBytes } from '../held-bytes.service.js';
import { readHistoryPage } from '../history-page.helper.js';

/** A log of `count` numbered entries of `pad` characters each, saying which of them were handed out. */
function numberedLog(params: { count: number; pad?: number; prefix?: string }) {
  const { count, pad = 0, prefix = 's' } = params;
  const handedOut: string[] = [];
  const entries: ChannelEntry[] = Array.from({ length: count }, (_unused, place) => ({
    channel: 'a',
    cursor: `${prefix}${String(place)}`,
    at: 1,
    type: place === 0 ? 'opened' : 'updated',
    pad: 'x'.repeat(pad),
  }));
  const log: ChannelLog = {
    append: () => Promise.resolve(),
    head: () => {
      const newest = entries.at(-1);

      return Promise.resolve({
        count: entries.length,
        newest: newest && { channel: 'a', cursor: newest.cursor, type: newest.type },
      });
    },
    async *read(from = 'start') {
      const begin = from === 'start' || !('after' in from) ? 0 : Number(from.after.slice(1)) + 1;

      for (const each of entries.slice(begin)) {
        handedOut.push(each.cursor);
        yield each;
      }
    },
  };

  return { log, handedOut };
}

const cursorsOf = (entries: ChannelEntry[]) => entries.map(({ cursor }) => cursor);

/** `readHistoryPage` with a pool no test comes near, unless it brings its own. */
const readPage = (
  params: Omit<Parameters<typeof readHistoryPage>[0], 'pool'> & { pool?: HeldBytes },
) => readHistoryPage({ pool: new HeldBytes(1024 * 1024 * 1024), ...params });

describe('readHistoryPage', () => {
  it('reads the entries just before the cursor, oldest first, and hands out only those', async () => {
    const { log, handedOut } = numberedLog({ count: 20 });

    expect(cursorsOf(await readPage({ log, before: 's10', limit: 3 }))).toEqual(['s7', 's8', 's9']);
    // The store seeks after the one before the page, and the read stops when the page is whole.
    expect(handedOut).toEqual(['s7', 's8', 's9']);
  });

  it('reads from the start when the page reaches it, and nothing before the first entry', async () => {
    const { log } = numberedLog({ count: 20 });

    expect(cursorsOf(await readPage({ log, before: 's2', limit: 50 }))).toEqual(['s0', 's1']);
    expect(await readPage({ log, before: 's0', limit: 5 })).toEqual([]);
  });

  it('refuses a page over what one request may read, never cutting it', async () => {
    // Three entries of 3 MiB are over the 8 MiB a request may read, two are not.
    const { log } = numberedLog({ count: 4, pad: 3 * 1024 * 1024 });

    await expect(readPage({ log, before: 's3', limit: 3 })).rejects.toMatchObject({
      reason: 'bad_request',
    });
    expect(await readPage({ log, before: 's3', limit: 2 })).toHaveLength(2);
  });

  it('refuses a cursor no entry has, a channel of bytes and an empty channel', async () => {
    const { log } = numberedLog({ count: 5 });

    await expect(readPage({ log, before: 's5', limit: 1 })).rejects.toMatchObject({
      reason: 'cursor_out_of_range',
    });
    await expect(
      readPage({ log: numberedLog({ count: 5, prefix: 'b' }).log, before: 's2', limit: 1 }),
    ).rejects.toMatchObject({ reason: 'bad_request' });
    await expect(
      readPage({ log: numberedLog({ count: 0 }).log, before: 's0', limit: 1 }),
    ).rejects.toMatchObject({ reason: 'not_found' });
  });

  it('is charged to the conversation’s pool while it reads, refused when it does not fit, and gives it back', async () => {
    const { log } = numberedLog({ count: 6, pad: 1_000 });
    const pool = new HeldBytes(10_000);

    // Three entries of about 1 KB fit in what is left, and are all given back when the page is read.
    expect(await readPage({ log, before: 's5', limit: 3, pool })).toHaveLength(3);
    expect(await readPage({ log, before: 's5', limit: 3, pool })).toHaveLength(3);

    // Pages asked at once cannot hold more together than the pool has: a pool with room for one
    // entry refuses a page of three, as a subscription is refused for history that does not fit.
    await expect(
      readPage({ log, before: 's5', limit: 3, pool: new HeldBytes(1_100) }),
    ).rejects.toMatchObject({ reason: 'too_many_subscriptions' });

    // A refused page gave back what it had taken.
    const small = new HeldBytes(1_100);

    await expect(readPage({ log, before: 's5', limit: 3, pool: small })).rejects.toBeDefined();
    expect(await readPage({ log, before: 's2', limit: 1, pool: small })).toHaveLength(1);
  });

  it('stops reading when the request leaves in the middle of the page, and gives back what it held', async () => {
    const { log: whole, handedOut } = numberedLog({ count: 20, pad: 100 });
    const leaving = new AbortController();
    const pool = new HeldBytes(10_000);
    // The client leaves as the store hands out its second entry.
    const log: ChannelLog = {
      ...whole,
      read: (from) =>
        (async function* () {
          for await (const entry of whole.read(from)) {
            yield entry;

            if (handedOut.length === 2) leaving.abort(new Error('left'));
          }
        })(),
    };

    await expect(
      readPage({ log, before: 's10', limit: 5, pool, signal: leaving.signal }),
    ).rejects.toThrow('left');
    // It stopped there, and what it held went back: a page of the same size fits again.
    expect(handedOut.length).toBeLessThan(5);
    expect(await readPage({ log: whole, before: 's10', limit: 5, pool })).toHaveLength(5);
  });

  it('stops reading when the request is aborted', async () => {
    const { log } = numberedLog({ count: 5 });
    const stopped = new AbortController();

    stopped.abort(new Error('left'));

    await expect(readPage({ log, before: 's4', limit: 2, signal: stopped.signal })).rejects.toThrow(
      'left',
    );
  });
});
