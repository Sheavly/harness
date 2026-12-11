import { describe, expect, it, vi } from 'vitest';
import { commandClosed, commandOpened, outputText } from '@sheavly/client/testing/frames.fake';
import { MAX_TAIL, MAX_TAIL_BYTES } from '@sheavly/protocol/subscription/subscription.constants';
import {
  subscribeFrameSchema,
  subscribeRequestSchema,
} from '@sheavly/protocol/subscription/subscription.validator';
import { nodeFeeds } from '../../testing/channels-feed.fake.js';
import { openOnFake } from '../../testing/remote-conversation.fake.js';
import { childNode, treeFeed, until } from '../../testing/tree-feed.fake.js';

const decoder = new TextDecoder();

/** An entry an extension wrote on its node's channel, as entry `n`. */
function extensionEntry(params: { node: string; n: number; type: string; text: string }) {
  const { node, n, type, text } = params;

  return subscribeFrameSchema.parse({
    channel: node,
    cursor: `s${String(n)}`,
    at: n,
    type,
    version: 1,
    data: {},
    text,
  });
}

/** A conversation whose node `name` has a channel the test writes on. */
async function withNode(name: string) {
  const nodes = nodeFeeds();
  const feed = nodes.of(name);
  const opened = await openOnFake({ nodes });

  return { ...opened, feed, port: opened.conversation.sourcePort(), stop: new AbortController() };
}

/** The `from` of every subscription asked for `channel`. */
function askedFor(params: {
  calls: readonly { name: string; call: { body?: unknown } }[];
  channel: string;
}) {
  return params.calls
    .filter(({ name }) => name === 'streamChannels')
    .flatMap(({ call }) => subscribeRequestSchema.parse(call.body).subscriptions)
    .filter(({ channel }) => channel === params.channel)
    .map(({ from }) => from);
}

/** Everything the iterable gives until it ends. */
async function drained<T>(items: AsyncIterable<T>): Promise<T[]> {
  const given: T[] = [];

  for await (const item of items) given.push(item);

  return given;
}

describe('the output of a node, by the kind of node it is', () => {
  /** A conversation whose tree holds the command `c3` and the agent `a2`, each with a channel. */
  async function withTree() {
    const nodes = nodeFeeds();
    const tree = treeFeed([
      childNode({ id: 'c3', kind: 'command' }),
      childNode({ id: 'a2', kind: 'agent' }),
    ]);

    nodes.of('c3').raw(commandOpened('c3'));
    nodes.of('c3').raw(outputText({ name: 'c3', offset: 0, text: 'built\n' }));
    nodes.of('c3').raw(commandClosed({ name: 'c3', bytes: 6 }));
    nodes.of('c3').completed();
    nodes.of('a2').opened();

    const opened = await openOnFake({ nodes, tree });

    return { ...opened, port: opened.conversation.sourcePort(), stop: new AbortController() };
  }

  it('asks for the last bytes of a command in the tree, which is what its tail counts', async () => {
    const { port, stop, server } = await withTree();

    expect(
      (await drained(port.nodeOutput({ node: 'c3', signal: stop.signal }))).map((chunk) =>
        decoder.decode(chunk),
      ),
    ).toEqual(['built\n']);
    expect(askedFor({ calls: server.calls, channel: 'c3' })).toEqual([
      `tail:${String(MAX_TAIL_BYTES)}`,
    ]);
  });

  it('does not follow an agent’s channel for output: it has none, and its tail counts entries', async () => {
    const { port, stop, server } = await withTree();

    expect(await drained(port.nodeOutput({ node: 'a2', signal: stop.signal }))).toEqual([]);
    expect(askedFor({ calls: server.calls, channel: 'a2' })).toEqual([]);
  });
});

describe('the source port of a conversation', () => {
  it('gives a command’s output as bytes, from its tail, up to the end of the node', async () => {
    const { feed, port, stop, server } = await withNode('c3');

    feed.raw(commandOpened('c3'));
    feed.raw(outputText({ name: 'c3', offset: 0, text: 'built\n' }));
    feed.raw(outputText({ name: 'c3', offset: 6, text: 'done\n' }));
    feed.raw(commandClosed({ name: 'c3', bytes: 11 }));
    feed.completed();

    const chunks = await drained(port.nodeOutput({ node: 'c3', signal: stop.signal }));

    expect(chunks.every((chunk) => chunk instanceof Uint8Array)).toBe(true);
    expect(chunks.map((chunk) => decoder.decode(chunk)).join('')).toBe('built\ndone\n');
    expect(askedFor({ calls: server.calls, channel: 'c3' })).toEqual([
      `tail:${String(MAX_TAIL_BYTES)}`,
    ]);
  });

  it('encodes each chunk of text once', async () => {
    const { feed, port, stop } = await withNode('c3');

    feed.raw(commandOpened('c3'));
    feed.raw(outputText({ name: 'c3', offset: 0, text: '€€' }));
    feed.raw(commandClosed({ name: 'c3', bytes: 6 }));
    feed.completed();

    const encode = vi.spyOn(TextEncoder.prototype, 'encode');
    // Only the encodes of the chunk's text count. Reading the channel costs some of its own (the
    // transport's, the same for any read of it); the port's are the rest.
    const encodesOfChunk = () => encode.mock.calls.filter(([text]) => text === '€€').length;
    const transport = await drained(port.nodeEntries({ node: 'c3', signal: stop.signal }));
    const transportEncodes = encodesOfChunk();
    const chunks = await drained(port.nodeOutput({ node: 'c3', signal: stop.signal }));
    const portEncodes = encodesOfChunk() - transportEncodes - transportEncodes;

    encode.mockRestore();
    expect(transport).toEqual([]);
    expect(chunks.map((chunk) => chunk.length)).toEqual([6]);
    expect(portEncodes).toBe(1);
  });

  it('ends quietly when the signal aborts, and the node goes on', async () => {
    const { feed, port, stop } = await withNode('c3');

    feed.raw(commandOpened('c3'));
    feed.raw(outputText({ name: 'c3', offset: 0, text: 'one\n' }));

    const heard: string[] = [];
    const reading = (async () => {
      for await (const chunk of port.nodeOutput({ node: 'c3', signal: stop.signal })) {
        heard.push(decoder.decode(chunk));
      }
    })();

    await until(() => heard.length === 1);
    stop.abort();
    await expect(reading).resolves.toBeUndefined();
  });

  it('gives the entries an extension wrote, of the types asked, and no built-in entry', async () => {
    const { feed, port, stop } = await withNode('x1');

    feed.opened();
    feed.raw(extensionEntry({ node: 'x1', n: 1, type: 'notes.line', text: 'first' }));
    feed.raw(extensionEntry({ node: 'x1', n: 2, type: 'notes.other', text: 'skipped' }));
    feed.raw(extensionEntry({ node: 'x1', n: 3, type: 'notes.line', text: 'second' }));
    feed.closed();

    const entries = await drained(
      port.nodeEntries({ node: 'x1', types: ['notes.line'], signal: stop.signal }),
    );

    expect(entries).toEqual([
      { type: 'notes.line', text: 'first' },
      { type: 'notes.line', text: 'second' },
    ]);
  });

  it('asks for the last entries of an extension node, not the last bytes', async () => {
    const { feed, port, stop, server } = await withNode('x1');

    feed.opened();
    feed.closed();
    await drained(port.nodeEntries({ node: 'x1', signal: stop.signal }));
    expect(askedFor({ calls: server.calls, channel: 'x1' })).toEqual([`tail:${String(MAX_TAIL)}`]);
  });

  it('fails with the backend’s refusal for a node it has no channel for', async () => {
    const { port, stop } = await withNode('c3');

    await expect(
      drained(port.nodeOutput({ node: 'ghost', signal: stop.signal })),
    ).rejects.toMatchObject({
      name: 'RefusedError',
      code: 'not_found',
    });
  });

  it('fails when the channel ended failed', async () => {
    const { feed, port, stop } = await withNode('c3');

    feed.raw(commandOpened('c3'));
    feed.failed();
    await expect(
      drained(port.nodeOutput({ node: 'c3', signal: stop.signal })),
    ).rejects.toMatchObject({
      name: 'ChannelFailedError',
    });
  });
});
