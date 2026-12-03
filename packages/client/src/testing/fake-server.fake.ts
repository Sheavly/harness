import type { z } from 'zod';
import { API_ROUTES, ENTRY_EVENT } from '@sheavly/protocol/api/api.constants';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { RouteName } from '@sheavly/protocol/api/api.types';
import { createClient } from '../client/client.helper.js';
import type { DownloadedFile } from '../client/client.types.js';
import type { FakeCall, FakeHandlers, FakeRefusal, FakeUpload } from './testing.types.js';

/** A route of the API, as a fake matches a request against it. */
type Matcher = { name: RouteName; method: string; pattern: RegExp; params: string[] };

const MATCHERS: Matcher[] = Object.entries(API_ROUTES).map(([name, route]) => ({
  name: name as RouteName,
  method: route.method.toUpperCase(),
  pattern: new RegExp(`^${route.path.replace(/\{\w+\}/g, '([^/]+)')}$`),
  params: [...route.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1] ?? ''),
}));

const refusal = (refuse: FakeRefusal['refuse']) =>
  Response.json(
    { error: { code: refuse.code, message: refuse.message ?? refuse.code } },
    { status: refuse.status },
  );

/**
 * Test-only: a server-sent event stream whose frames are `items`, each as `encode` says. They are
 * taken one at a time as the reader asks, so a handler that throws drops the connection after the
 * frames before it were read, as a network that fails does, and not before: a stream that errors
 * discards what it holds unread.
 */
function sse<T>(params: { items: AsyncIterable<T>; encode: (item: T) => string }): Response {
  const encoder = new TextEncoder();
  const items = params.items[Symbol.asyncIterator]();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await items.next();

      if (next.done) controller.close();
      else controller.enqueue(encoder.encode(params.encode(next.value)));
    },
    async cancel() {
      await items.return?.();
    },
  });

  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}

/** Test-only: a conversation stream's entry as the backend sends it, with its `seq` as the id. */
const entryFrame = (entry: StreamEntry) =>
  `event: ${ENTRY_EVENT}\nid: ${String(entry.seq)}\ndata: ${JSON.stringify(entry)}\n\n`;

/**
 * Test-only: a subscribe stream's frame as the backend sends it: `head`, `replayed`, `end`,
 * `snapshot` and `live` under their own event names, every entry as `entry`, and no id, since one
 * id cannot carry the cursors of several channels.
 */
function subscribeFrame(frame: SubscribeFrame): string {
  const named =
    frame.type === 'head' ||
    frame.type === 'replayed' ||
    frame.type === 'end' ||
    frame.type === 'snapshot' ||
    frame.type === 'live';

  return `event: ${named ? frame.type : ENTRY_EVENT}\ndata: ${JSON.stringify(frame)}\n\n`;
}

/**
 * Test-only: a `fetch` that answers the API's routes the way `handlers` say, for a UI's tests of
 * its own logic (the real routes are tested end to end where they live, in the backend). Each
 * request is matched to its route from `API_ROUTES`; a JSON answer is checked against the route's
 * schema, so a fake can't answer what the real backend couldn't. `calls` records every call.
 */
export function fakeServer(handlers: FakeHandlers) {
  const calls: { name: RouteName; call: FakeCall }[] = [];

  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    const matcher = MATCHERS.find(
      ({ method, pattern }) => method === request.method && pattern.test(pathname),
    );

    if (!matcher) return refusal({ status: 404, code: 'not_found', message: 'No such route' });

    const values = matcher.pattern.exec(pathname)?.slice(1) ?? [];
    const params = Object.fromEntries(
      matcher.params.map((param, index) => [param, values[index] ?? '']),
    );
    const call = { params, body: await bodyOf({ request, name: matcher.name }) };

    calls.push({ name: matcher.name, call });

    return answer({ name: matcher.name, call, handlers });
  };

  return { fetch, calls };
}

/** Test-only: a request's body as a fake handler gets it: the file as sent, or the parsed JSON. */
async function bodyOf(params: { request: Request; name: RouteName }): Promise<unknown> {
  const { request, name } = params;

  if ('rawBody' in API_ROUTES[name]) {
    return {
      bytes: new Uint8Array(await request.arrayBuffer()),
      mediaType: request.headers.get('content-type') ?? '',
      name: new URL(request.url).searchParams.get('name') ?? undefined,
    } satisfies FakeUpload;
  }

  const text = await request.text();

  return text ? (JSON.parse(text) as unknown) : undefined;
}

/** Test-only: the answer of a download route, with the headers the backend gives a file. */
function fileResponse(file: DownloadedFile): Response {
  return new Response(file.bytes as NonNullable<ConstructorParameters<typeof Response>[0]>, {
    headers: {
      'content-type': file.mediaType,
      'content-length': String(file.bytes.byteLength),
      ...(file.name !== undefined && {
        'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      }),
    },
  });
}

/** Test-only: a client of `server`, with a token of the shape the real one has. */
export const clientOn = (server: ReturnType<typeof fakeServer>) =>
  createClient({
    url: 'http://server.test',
    token: 'secret-token-0123456789',
    fetch: server.fetch,
  });

/** What the fake answers route `name`: its handler's answer, checked, or `not_found`. */
async function answer(params: {
  name: RouteName;
  call: FakeCall;
  handlers: FakeHandlers;
}): Promise<Response> {
  const { name, call, handlers } = params;
  const handler = handlers[name] as ((call: FakeCall) => unknown) | undefined;

  if (!handler) return refusal({ status: 404, code: 'not_found', message: `No fake for ${name}` });

  const route = API_ROUTES[name];
  const result = await handler(call);

  if (result && typeof result === 'object' && 'refuse' in result) {
    return refusal((result as FakeRefusal).refuse);
  }

  if ('bytes' in route.response) return fileResponse(result as DownloadedFile);

  if ('stream' in route.response) {
    return name === 'streamChannels'
      ? sse({ items: result as AsyncIterable<SubscribeFrame>, encode: subscribeFrame })
      : sse({ items: result as AsyncIterable<StreamEntry>, encode: entryFrame });
  }

  if ('schema' in route.response) {
    const schema: z.ZodType = route.response.schema;

    return Response.json(schema.parse(result), { status: route.response.status });
  }

  return new Response(null, { status: 204 });
}
