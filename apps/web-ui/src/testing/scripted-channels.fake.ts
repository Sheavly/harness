import { fakeServer } from '@sheavly/client/testing/fake-server.fake';
import { agentNode, serviceNode, treeSnapshot } from '@sheavly/client/testing/frames.fake';
import type { FakeHandlers, FakeRefusal } from '@sheavly/client/testing/testing.types';
import { createClient } from '@sheavly/client/client/client.helper';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { treeSnapshotSchema } from '@sheavly/protocol/tree/tree.validator';
import type { ScriptedConnection } from './testing.types.js';

export const SCRIPTED_ID = conversationIdSchema.parse('00000000-0000-4000-8000-000000000001');

/**
 * One connection of a stream the test writes by hand: frames and errors are pushed as the test
 * wants them, `end` closes it as a server does, and `aborted` says the client let go of it.
 */
function connectionOf(params: { channel: string; from: string; signal: AbortSignal | undefined }): {
  connection: ScriptedConnection;
  stream: AsyncIterable<SubscribeFrame>;
} {
  const queue: (SubscribeFrame | Error)[] = [];
  let over = false;
  let wake: (() => void) | undefined;
  const connection: ScriptedConnection = {
    channel: params.channel,
    from: params.from,
    aborted: false,
    push: (item) => {
      queue.push(item);
      wake?.();
    },
    end: () => {
      over = true;
      wake?.();
    },
  };
  // Written by hand: an async generator parked on a promise would hold `return()` back, and a
  // client that lets go of a stream must not wait for the next frame to do it.
  const release = () => {
    connection.aborted = true;
    over = true;
    wake?.();
  };

  // A real fetch fails a read when its signal aborts; the fake server's body does not know of it.
  // A signal that aborted before the request got here (a source left at once) has no event to come.
  if (params.signal?.aborted) release();
  else params.signal?.addEventListener('abort', release, { once: true });

  const iterator: AsyncIterator<SubscribeFrame> = {
    next: async () => {
      while (queue.length === 0 && !over) {
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }

      const item = queue.shift();

      if (item instanceof Error) throw item;

      return item ? { value: item, done: false } : { value: undefined, done: true };
    },
    return: () => {
      release();

      return Promise.resolve({ value: undefined, done: true });
    },
  };

  return { connection, stream: { [Symbol.asyncIterator]: () => iterator } };
}

/**
 * Test-only: a client over a fake server whose `streamChannels` hands the test one connection for
 * each request (`connections`, in order; `onOpen` hears each as it opens, to script its first
 * frames), whose `getTree` holds an agent `main`, a service `svc` and the nodes of `nodes`, and
 * that answers what `handlers` adds. The client is the real one, so what a test pushes is parsed
 * as a page would parse it.
 */
export function scriptedChannels(
  params: {
    handlers?: FakeHandlers;
    onOpen?: (connection: ScriptedConnection) => void;
    nodes?: object[];
    /** Refuses a connection, as a server does, while it answers one: the refusal's status and code. */
    refuse?: () => FakeRefusal['refuse'] | undefined;
  } = {},
) {
  const connections: ScriptedConnection[] = [];
  /** The signal of each stream request, in the order they were made: the handler takes its own. */
  const signals: (AbortSignal | undefined)[] = [];
  const nodes = [agentNode({ id: 'main' }), serviceNode({ id: 'svc' }), ...(params.nodes ?? [])];
  const server = fakeServer({
    getTree: () => treeSnapshotSchema.parse(treeSnapshot({ n: 1, nodes })),
    streamChannels: (call) => {
      const refused = params.refuse?.();

      if (refused) {
        signals.shift();

        return { refuse: refused };
      }

      const [subscription] = (call.body as { subscriptions: { channel: string; from: string }[] })
        .subscriptions;
      const { connection, stream } = connectionOf({
        channel: subscription?.channel ?? '',
        from: subscription?.from ?? '',
        signal: signals.shift(),
      });

      connections.push(connection);
      params.onOpen?.(connection);

      return stream;
    },
    ...params.handlers,
  });
  const client = createClient({
    url: 'http://server.test',
    token: 'secret-token-0123456789',
    fetch: (input, init) => {
      // The only route a client asks with QUERY that this fake serves is the subscription.
      if (init?.method === 'QUERY') signals.push(init.signal ?? undefined);

      return server.fetch(input, init);
    },
    reconnect: { attempts: 1, wait: () => Promise.resolve() },
  });

  return { client, server, connections };
}
