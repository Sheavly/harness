import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { until } from '@sheavly/testing/wait/until.fake';
import { BodyReaders } from '../body-readers.service.js';

const A = conversationIdSchema.parse('00000000-0000-4000-8000-00000000000a');
const B = conversationIdSchema.parse('00000000-0000-4000-8000-00000000000b');
const C = conversationIdSchema.parse('00000000-0000-4000-8000-00000000000c');
const never = new AbortController().signal;
const BODY = new Uint8Array([1]);

/** A body that arrives when `arrive` is called, and the order in which reads started. */
function controlled(started: string[], name: string) {
  const body = Promise.withResolvers<Uint8Array>();

  return {
    read: () => {
      started.push(name);

      return body.promise;
    },
    arrive: () => body.resolve(BODY),
  };
}

describe('BodyReaders', () => {
  it('reads bodies in the order they came when the host has one reader', async () => {
    const readers = new BodyReaders({ reads: 1 });
    const started: string[] = [];
    const first = controlled(started, 'first');
    const second = controlled(started, 'second');
    const third = controlled(started, 'third');
    const one = readers.admit(A).readBody({ signal: never, read: first.read });
    const two = readers.admit(B).readBody({ signal: never, read: second.read });
    const three = readers.admit(C).readBody({ signal: never, read: third.read });

    await until(() => started.length === 1);
    first.arrive();
    (await one).freeReader();
    await until(() => started.length === 2);
    second.arrive();
    (await two).freeReader();
    third.arrive();
    await three;

    expect(started).toEqual(['first', 'second', 'third']);
  });

  it('keeps the reader of a body that was read until it is given back', async () => {
    const readers = new BodyReaders({ reads: 1 });
    const started: string[] = [];
    const second = controlled(started, 'second');
    const first = await readers.admit(A).readBody({ signal: never, read: async () => BODY });
    const waiting = readers.admit(B).readBody({ signal: never, read: second.read });

    // The first body is in memory, waiting for an ingest slot: it still counts as a reader.
    await Promise.resolve();
    expect(started).toEqual([]);

    first.freeReader();
    await until(() => started.length === 1);
    second.arrive();
    (await waiting).freeReader();
  });

  it('reads one body of a conversation at a time, while another conversation reads beside it', async () => {
    const readers = new BodyReaders({ reads: 4 });
    const started: string[] = [];
    const a1 = controlled(started, 'a1');
    const a2 = controlled(started, 'a2');
    const b1 = controlled(started, 'b1');
    const one = readers.admit(A).readBody({ signal: never, read: a1.read });
    const two = readers.admit(A).readBody({ signal: never, read: a2.read });
    const other = readers.admit(B).readBody({ signal: never, read: b1.read });

    await until(() => started.length === 2);
    expect(started).toEqual(['a1', 'b1']);

    a1.arrive();
    (await one).freeReader();
    await until(() => started.length === 3);
    a2.arrive();
    b1.arrive();
    await Promise.all([two, other]);
  });

  it('ends the wait of a reader whose request goes away, with its reason, without reading', async () => {
    const readers = new BodyReaders({ reads: 1 });
    const started: string[] = [];
    const first = controlled(started, 'first');
    const gone = new AbortController();
    const holding = readers.admit(A).readBody({ signal: never, read: first.read });
    const waiting = readers.admit(B).readBody({
      signal: gone.signal,
      read: controlled(started, 'waiting').read,
    });
    const reason = new Error('request closed');

    await until(() => started.length === 1);
    gone.abort(reason);
    await expect(waiting).rejects.toBe(reason);

    first.arrive();
    (await holding).freeReader();
    expect(started).toEqual(['first']);
  });

  it('gives its reader back when the read fails, so the line moves on', async () => {
    const readers = new BodyReaders({ reads: 1 });
    const failing = readers.admit(A).readBody({
      signal: never,
      read: () => Promise.reject(new Error('broke off')),
    });
    const next = readers.admit(B).readBody({ signal: never, read: async () => BODY });

    await expect(failing).rejects.toThrow('broke off');
    expect((await next).bytes).toBe(BODY);
  });

  it('refuses an upload past the conversation’s cap, or the host’s, as busy, and counts it again once one ends', () => {
    const readers = new BodyReaders({ perConversation: 2, inFlight: 3 });
    const first = readers.admit(A);

    readers.admit(A);
    expect(() => readers.admit(A)).toThrow(expect.objectContaining({ reason: 'busy' }));

    readers.admit(B);
    expect(readers.held).toBe(3);
    expect(() => readers.admit(C)).toThrow(expect.objectContaining({ reason: 'busy' }));

    first.end();
    first.end();
    expect(readers.held).toBe(2);
    expect(readers.admit(C)).toBeDefined();
  });
});
