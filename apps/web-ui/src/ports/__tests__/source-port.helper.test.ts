import { describe, expect, it } from 'vitest';
import {
  commandClosed,
  commandOpened,
  endedAs,
  outputText,
} from '@sheavly/client/testing/frames.fake';
import { MAX_TAIL, MAX_TAIL_BYTES } from '@sheavly/protocol/subscription/subscription.constants';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeFrameSchema } from '@sheavly/protocol/subscription/subscription.validator';
import { SCRIPTED_ID, scriptedChannels } from '../../testing/scripted-channels.fake.js';
import { sourcePortOf } from '../source-port.helper.js';

const decoder = new TextDecoder();

/** The entry numbered `n` that an extension wrote on the channel of `node`. */
const extensionEntry = (params: { node: string; n: number; type: string; text: string }) =>
  subscribeFrameSchema.parse({
    version: 1,
    data: {},
    text: params.text,
    type: params.type,
    at: params.n,
    cursor: 's'.concat(String(params.n)),
    channel: params.node,
  });

/** A command's whole channel, as the server sends it: opened, its output, closed, then over. */
const commandChannel = (params: { node: string; chunks: string[] }): SubscribeFrame[] => {
  const { node, chunks } = params;
  let offset = 0;
  const output = chunks.map((text) => {
    const frame = outputText({ name: node, offset, text });

    offset += new TextEncoder().encode(text).length;

    return frame;
  });

  return [
    commandOpened(node),
    ...output,
    commandClosed({ name: node, bytes: offset }),
    endedAs({ name: node, reason: 'completed' }),
  ];
};

/** A conversation whose nodes' channels hold `channels` (by node), as a server would send them. */
function withChannels(channels: Record<string, SubscribeFrame[]>) {
  const world = scriptedChannels({
    onOpen: (connection) => {
      for (const frame of channels[connection.channel] ?? []) connection.push(frame);
    },
  });
  const stop = new AbortController();
  const port = sourcePortOf({ client: world.client, id: SCRIPTED_ID });
  const asked = (route: string) => world.server.calls.filter(({ name }) => name === route).length;

  return { ...world, port, stop, asked };
}

async function drained<T>(items: AsyncIterable<T>): Promise<T[]> {
  const all: T[] = [];

  for await (const item of items) all.push(item);

  return all;
}

describe('sourcePortOf', () => {
  it('gives a service’s output as bytes, from the tail, and ends with the channel', async () => {
    const { port, stop, connections } = withChannels({
      svc: commandChannel({ node: 'svc', chunks: ['one\n', 'two ✓\n'] }),
    });
    const chunks = await drained(port.nodeOutput({ node: 'svc', signal: stop.signal }));

    expect(chunks.map((chunk) => decoder.decode(chunk))).toEqual(['one\n', 'two ✓\n']);
    expect(connections.map(({ channel, from }) => [channel, from])).toEqual([
      ['svc', `tail:${String(MAX_TAIL_BYTES)}`],
    ]);
  });

  it('follows a node the tree does not hold yet as a command', async () => {
    const { port, stop } = withChannels({
      c9: commandChannel({ node: 'c9', chunks: ['late\n'] }),
    });
    const chunks = await drained(port.nodeOutput({ node: 'c9', signal: stop.signal }));

    expect(chunks.map((chunk) => decoder.decode(chunk))).toEqual(['late\n']);
  });

  it('ends at once, with no lines and no stream, for a node that has no output', async () => {
    const { port, stop, asked } = withChannels({});

    expect(await drained(port.nodeOutput({ node: 'main', signal: stop.signal }))).toEqual([]);
    expect(asked('getTree')).toBe(1);
    expect(asked('streamChannels')).toBe(0);
  });

  it('gives the entries an extension wrote, of the types asked, and no built-in entry', async () => {
    const { port, stop, connections } = withChannels({
      x1: [
        commandOpened('x1'),
        extensionEntry({ node: 'x1', n: 1, type: 'notes.line', text: 'alpha' }),
        extensionEntry({ node: 'x1', n: 2, type: 'notes.other', text: 'left out' }),
        extensionEntry({ node: 'x1', n: 3, type: 'notes.line', text: 'gamma' }),
        endedAs({ name: 'x1', reason: 'completed' }),
      ],
    });
    const asked = { node: 'x1', types: ['notes.line'], signal: stop.signal };
    const entries = await drained(port.nodeEntries(asked));

    expect(entries.map(({ type }) => type)).toEqual(['notes.line', 'notes.line']);
    expect(entries.map(({ text }) => text)).toEqual(['alpha', 'gamma']);
    expect(connections[0]?.from).toBe(`tail:${String(MAX_TAIL)}`);
  });

  it('gives every entry of an extension when no type is asked for', async () => {
    const { port, stop } = withChannels({
      x1: [
        extensionEntry({ node: 'x1', n: 1, type: 'notes.line', text: 'a' }),
        extensionEntry({ node: 'x1', n: 2, type: 'notes.other', text: 'b' }),
        endedAs({ name: 'x1', reason: 'completed' }),
      ],
    });

    expect(await drained(port.nodeEntries({ node: 'x1', signal: stop.signal }))).toHaveLength(2);
  });

  it('ends quietly when the signal aborts, and lets go of the connection', async () => {
    const { port, stop, connections } = withChannels({
      svc: [commandOpened('svc'), outputText({ name: 'svc', offset: 0, text: 'one\n' })],
    });
    const heard: string[] = [];
    const reading = (async () => {
      for await (const chunk of port.nodeOutput({ node: 'svc', signal: stop.signal })) {
        heard.push(decoder.decode(chunk));
      }
    })();

    await expect.poll(() => heard).toEqual(['one\n']);
    stop.abort();
    await expect(reading).resolves.toBeUndefined();
    expect(connections[0]?.aborted).toBe(true);
  });

  it('fails when the server refuses the node’s channel, with the client’s refusal', async () => {
    const world = scriptedChannels({ refuse: () => ({ status: 404, code: 'not_found' }) });
    const port = sourcePortOf({ client: world.client, id: SCRIPTED_ID });

    await expect(
      drained(port.nodeOutput({ node: 'svc', signal: new AbortController().signal })),
    ).rejects.toMatchObject({ name: 'RefusedError', code: 'not_found' });
  });

  it('fails when the channel ended failed', async () => {
    const { port, stop } = withChannels({
      svc: [commandOpened('svc'), endedAs({ name: 'svc', reason: 'failed' })],
    });

    await expect(
      drained(port.nodeOutput({ node: 'svc', signal: stop.signal })),
    ).rejects.toMatchObject({
      name: 'ChannelFailedError',
    });
  });

  it('refuses a node name that is no node id, before any request about its channel', async () => {
    const { port, stop, asked } = withChannels({});

    await expect(
      drained(port.nodeEntries({ node: '../tree', signal: stop.signal })),
    ).rejects.toThrow();
    expect(asked('streamChannels')).toBe(0);
  });
});
