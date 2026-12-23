import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { RouteName } from '@sheavly/protocol/api/api.types';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { LIVE_CONTENT_TYPE } from '@sheavly/protocol/live/live.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ExtensionActionCalls } from '../extension/extension-action-caller.service.js';
import type { ExtensionActionCaller } from '../extension/extension-actions.types.js';
import { AnswerError, AnswerTooLargeError, RedirectedError } from '../errors/client.errors.js';
import { readBoundedBytes, readBoundedText } from './bounded-body.helper.js';
import type {
  AnswerOf,
  CallParams,
  ClientOptions,
  DownloadedFile,
  DownloadRoute,
  EmptyRoute,
  FramesRoute,
  JsonRoute,
  PublicClientOptions,
  PublicJsonRoute,
  StreamRoute,
  UploadFile,
  UploadRoute,
} from './client.types.js';
import { parseServerError } from './client.validator.js';
import { fileNameOf } from './content-disposition.utils.js';
import { GATEWAY_REQUEST_INIT } from './gateway.constants.js';
import { checkGatewayUrl, joinUrl } from './join-url.utils.js';
import { checkAttachmentParams, checkExtensionParams } from './path-params.helper.js';
import { refusalError } from './refusal.helper.js';
import { PUBLIC_ANSWER_MAX_BYTES } from './public-answer.constants.js';
import { REFUSAL_MAX_BYTES } from './refusal.constants.js';

/**
 * A client for a harness backend, built from the API's routes (`API_ROUTES`): one call per route,
 * its path params and body typed from the contract's schemas, and every JSON answer parsed with
 * the route's own schema, so ids keep their brands and a backend that drifted from the contract
 * fails loudly. A refused request throws `RefusedError` with the backend's code.
 *
 * With `gateway: true` the client has no token and sends no `Authorization` header (see
 * `ClientOptions`); `TypeError` if a token is given with it, or if its `url` is not an absolute
 * http(s) URL without credentials, query or fragment.
 */
export function createClient(options: ClientOptions) {
  // The types refuse both; a caller of plain JavaScript gets here. The messages name no value, so
  // a token or a credential in the URL is in no error. Any `gateway` value counts, not only `true`.
  if (options.gateway !== undefined && options.token !== undefined) {
    throw new TypeError('A gateway client takes no token');
  }

  if (options.gateway) checkGatewayUrl(options.url);

  const send = (params: { name: RouteName; call: Record<string, unknown> }) =>
    request({ options, ...params });

  return {
    /** How the streams followed through this client reconnect (`ClientOptions.reconnect`). */
    reconnect: options.reconnect ?? {},
    /** Calls a route that answers JSON, and returns its answer, parsed. */
    call<N extends JsonRoute>(name: N, call: CallParams<N>): Promise<AnswerOf<N>> {
      return callJson({ options, name, call });
    },
    /**
     * The actions extension `name` serves in conversation `id`: `client.extension({ id, name })
     * .call(action, body)`, one call of the contract's single open route. Names are checked
     * before the request, and the answer is the JSON the action's own schema allowed.
     */
    extension(target: { id: ConversationId; name: string }): ExtensionActionCaller {
      return new ExtensionActionCalls({
        ...target,
        send: (call) => callJson({ options, name: 'callExtensionAction', call }),
      });
    },
    /** Calls a route that answers nothing (`204`). */
    async send<N extends EmptyRoute>(name: N, call: CallParams<N>): Promise<void> {
      await send({ name, call });
    },
    /**
     * Uploads `file` to a route that takes a file as its body, and returns what it answers,
     * parsed (an attachment's reference and record). A file the backend refuses throws
     * `AttachmentRefusedError`, whose `reason` says why.
     */
    async upload<N extends UploadRoute>(name: N, call: CallParams<N>): Promise<AnswerOf<N>> {
      return callJson({ options, name, call });
    },
    /**
     * Downloads the file a route answers: its bytes (read to at most `MAX_ATTACHMENT_BYTES`), the
     * media type the backend stored for it, and the name it gave it.
     */
    async download<N extends DownloadRoute>(name: N, call: CallParams<N>): Promise<DownloadedFile> {
      const response = await send({ name, call });
      const mediaType = response.headers.get('content-type');

      if (mediaType === null) throw new AnswerError({ route: name, cause: 'no content-type' });

      return {
        bytes: await readBoundedBytes({
          response,
          route: name,
          maxBytes: MAX_ATTACHMENT_BYTES,
        }),
        mediaType,
        name: fileNameOf(response.headers.get('content-disposition')),
      };
    },
    /**
     * Opens a route's server-sent event stream: its body, raw, for a UI to save or read. The
     * caller ends it: read it to its end, cancel it, or pass a `signal` that aborts. A stream
     * dropped with none of these stays open until the server ends it.
     */
    async open<N extends StreamRoute>(
      name: N,
      call: CallParams<N>,
    ): Promise<ReadableStream<Uint8Array>> {
      const response = await send({ name, call });

      if (!response.body) throw new AnswerError({ route: name, cause: 'no body' });

      // Only the body leaves this function, and the caller may not read it for a while (a reader
      // opens its stream, sends, and reads after). Node's fetch cancels the body of a response that
      // is collected while it is still unread and unlocked, which ends the stream with nothing
      // wrong on the wire: the reader sees a clean end and misses what the server sent. Piping it
      // locks the original body now; the pipe moves only as fast as the caller reads.
      return response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>());
    },
    /**
     * Opens the route that answers live frames: its body, raw, for `followFrames` to decode. It
     * is `application/octet-stream` or it is refused (`AnswerError`) and the body cancelled, so a
     * server that answers anything else is never parsed as frames. The caller ends it as `open`'s.
     */
    async openFrames<N extends FramesRoute>(
      name: N,
      call: CallParams<N>,
    ): Promise<ReadableStream<Uint8Array>> {
      const response = await send({ name, call });
      const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();

      if (!response.body || type !== LIVE_CONTENT_TYPE) {
        await response.body?.cancel();

        throw new AnswerError({ route: name, cause: 'not a live frame stream' });
      }

      // Piped for the reason `open` pipes: the body must be locked before the caller reads it.
      return response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>());
    },
  };
}

/**
 * A client with no token, for the routes the contract marks `public` (health and the handshake):
 * it holds no token, so it can never send one. A private route name is a type error, and a
 * caller that gets past the types is refused at run time.
 */
export function createPublicClient(options: PublicClientOptions) {
  // Only the two fields are kept, so a token smuggled into `options` is dropped, not sent.
  const connection: PublicClientOptions = {
    url: options.url,
    ...(options.fetch && { fetch: options.fetch }),
  };

  return {
    /** Calls a public route that answers JSON, and returns its answer, parsed. */
    call<N extends PublicJsonRoute>(name: N, call: CallParams<N>): Promise<AnswerOf<N>> {
      if (!('public' in API_ROUTES[name])) {
        return Promise.reject(new TypeError(`${name} is not a public route`));
      }

      return callJson({ options: connection, name, call });
    },
  };
}

/** What a request needs of a client's options: where, and its way of proving who it is, if any. */
type ConnectionOptions = PublicClientOptions & { token?: string; gateway?: true };

/** One call to a JSON route: the request, and its answer parsed with the route's schema. */
async function callJson<N extends JsonRoute | UploadRoute>(params: {
  options: ConnectionOptions;
  name: N;
  call: CallParams<N>;
}): Promise<AnswerOf<N>> {
  const { options, name, call } = params;
  const response = await request({ options, name, call });
  const parsed = API_ROUTES[name].response.schema.safeParse(await readAnswer({ response, name }));

  if (!parsed.success) throw new AnswerError({ route: name, cause: parsed.error });

  return parsed.data as AnswerOf<N>;
}

/**
 * A JSON route's answer, parsed from text. A public route's answer is read through a bound: its
 * sender may be anything that listens on the address, so it is not buffered without limit.
 * A private route's answer comes from a server the caller already trusts with its token.
 */
async function readAnswer(params: {
  response: Response;
  name: JsonRoute | UploadRoute;
}): Promise<unknown> {
  const { response, name } = params;

  if (!isPublic(name)) return response.json();

  return JSON.parse(
    await readBoundedText({ response, route: name, maxBytes: PUBLIC_ANSWER_MAX_BYTES }),
  );
}

function isPublic(name: RouteName): boolean {
  return 'public' in API_ROUTES[name];
}

/**
 * Fetches `url` for route `name`. A public route is never redirected: whatever answers the
 * address is the one asked, so a redirect to another host is `RedirectedError`, not an answer
 * about that host. A private route keeps `fetch`'s default (undici drops `Authorization` when a
 * redirect leaves the origin).
 */
async function fetchRoute(params: {
  options: PublicClientOptions;
  name: RouteName;
  url: URL;
  init: RequestInit;
}): Promise<Response> {
  const { options, name, url, init } = params;

  if (!isPublic(name)) return (options.fetch ?? fetch)(url, init);

  // `manual` hands the redirect answer back instead of failing, so it is recognised by what it
  // is, not by how a particular fetch words its error.
  const response = await (options.fetch ?? fetch)(url, { ...init, redirect: 'manual' });

  if (!isRedirect(response)) return response;

  // Discarded unread: whatever redirects is not asked for a body.
  await response.body?.cancel();

  throw new RedirectedError({ route: name });
}

/** A redirect as Node's fetch (a 3xx answer) or a browser's (`opaqueredirect`) reports it. */
function isRedirect(response: Response): boolean {
  return (
    response.type === 'opaqueredirect' ||
    response.redirected ||
    (response.status >= 300 && response.status <= 399)
  );
}

/**
 * One request to route `name`: its path filled in and joined to the path of the client's URL, its
 * body as JSON, and the token as a header on a private route only. A public route never gets it,
 * so it can't reach a server that has not proved it holds the token. A gateway client has no
 * token and sends no `Authorization` header on any route.
 */
async function request(params: {
  options: ConnectionOptions;
  name: RouteName;
  call: Record<string, unknown>;
}): Promise<Response> {
  const { options, name, call } = params;

  checkAttachmentParams({ name, call });
  checkExtensionParams({ name, call });

  const route = API_ROUTES[name];
  const path = route.path.replace(/\{(\w+)\}/g, (_match, param: string) =>
    encodeURIComponent(String(call[param])),
  );
  const { signal, body, file } = call as {
    signal?: AbortSignal;
    body?: unknown;
    file?: UploadFile;
  };
  const url = joinUrl({ base: options.url, path });

  if ('rawBody' in route && file?.name !== undefined) url.searchParams.set('name', file.name);

  const response = await fetchRoute({
    options,
    name,
    url,
    init: {
      ...(options.gateway && GATEWAY_REQUEST_INIT),
      method: route.method.toUpperCase(),
      headers: {
        ...(!isPublic(name) &&
          !options.gateway && { authorization: `Bearer ${tokenFor(options)}` }),
        ...('body' in route && { 'content-type': 'application/json' }),
        ...('rawBody' in route && file && { 'content-type': file.mediaType }),
      },
      // Only a missing body is `{}`: `null` is a JSON value an open route (an action) may take.
      ...('body' in route && { body: JSON.stringify(body === undefined ? {} : body) }),
      ...('rawBody' in route && file && { body: file.bytes as NonNullable<RequestInit['body']> }),
      ...(signal && { signal }),
    },
  });

  if (response.ok) return response;

  const refused = parseServerError(await readRefusal({ response, name }));

  throw refusalError({
    name,
    status: response.status,
    code: refused?.error.code,
    message: refused?.error.message ?? `The backend answered ${String(response.status)}`,
  });
}

/**
 * The text of a refusal. A public route's is bounded like its answers and too much is an error; a
 * private route's is bounded too, but too much reads as no text, so the refusal keeps its status
 * and a fixed message instead of failing on what a hostile server sent.
 */
async function readRefusal(params: { response: Response; name: RouteName }): Promise<string> {
  const { response, name } = params;

  if (isPublic(name)) {
    return readBoundedText({ response, route: name, maxBytes: PUBLIC_ANSWER_MAX_BYTES });
  }

  try {
    return await readBoundedText({ response, route: name, maxBytes: REFUSAL_MAX_BYTES });
  } catch (caughtError) {
    // Only the bound is expected here; a body that fails to stream is not hidden.
    if (caughtError instanceof AnswerTooLargeError) return '';

    throw caughtError;
  }
}

/** The token a private route needs; a client with none can't call one. */
function tokenFor(options: { token?: string }): string {
  if (options.token === undefined) throw new TypeError('A private route needs a token');

  return options.token;
}
