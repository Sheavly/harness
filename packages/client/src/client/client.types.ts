import type { z } from 'zod';
import type { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { PublicRouteName, RouteName } from '@sheavly/protocol/api/api.types';

type RouteOf<N extends RouteName> = (typeof API_ROUTES)[N];

/** The `{param}`s in a route's path, as an object of strings. */
type PathParams<P extends string> = P extends `${string}{${infer Param}}${infer Rest}`
  ? Record<Param, string> & PathParams<Rest>
  : unknown;

/** A route's body, as its schema accepts it; none when it takes none. */
type BodyOf<R> = R extends { body: z.ZodType } ? { body: z.input<R['body']> } : unknown;

/** A file to upload: its bytes, the media type it declares, and the name it had, if any. */
export type UploadFile = {
  bytes: Uint8Array;
  /** Sent as the request's `Content-Type`: the backend checks the bytes really are this type. */
  mediaType: string;
  name?: string;
};

/** A route that takes a file as its body takes it as `file`. */
type FileOf<R> = R extends { rawBody: unknown } ? { file: UploadFile } : unknown;

/** What a call to route `N` takes: its path params and its body, each only when it has any. */
export type CallParams<N extends RouteName> = PathParams<RouteOf<N>['path']> &
  BodyOf<RouteOf<N>> &
  FileOf<RouteOf<N>> & { signal?: AbortSignal };

/** The routes that take a file's bytes as their body, and answer JSON. */
export type UploadRoute = {
  [N in RouteName]: RouteOf<N> extends { rawBody: unknown } ? N : never;
}[RouteName];

/** The routes that answer a file's bytes. */
export type DownloadRoute = {
  [N in RouteName]: RouteOf<N>['response'] extends { bytes: true } ? N : never;
}[RouteName];

/** A file a download answered: its bytes, the media type stored for it and the name it was given. */
export type DownloadedFile = {
  bytes: Uint8Array;
  mediaType: string;
  /** For display only, as a server says it: never a path to write to. */
  name: string | undefined;
};

/** The routes that answer JSON for a JSON request, and what each answers. */
export type JsonRoute = {
  [N in RouteName]: RouteOf<N>['response'] extends { schema: z.ZodType }
    ? RouteOf<N> extends { rawBody: unknown }
      ? never
      : N
    : never;
}[RouteName];

/** The routes that answer nothing (`204`). */
export type EmptyRoute = {
  [N in RouteName]: RouteOf<N>['response'] extends { status: 204 } ? N : never;
}[RouteName];

/** The routes that stream server-sent events. */
export type StreamRoute = {
  [N in RouteName]: RouteOf<N>['response'] extends { stream: z.ZodType } ? N : never;
}[RouteName];

/** The routes that answer length-prefixed binary live frames. */
export type FramesRoute = {
  [N in RouteName]: RouteOf<N>['response'] extends { frames: z.ZodType } ? N : never;
}[RouteName];

/** What each frame of stream route `N` holds, parsed with the route's schema. */
export type ItemOf<N extends StreamRoute> = RouteOf<N>['response'] extends { stream: infer S }
  ? S extends z.ZodType
    ? z.output<S>
    : never
  : never;

/**
 * One frame of a server-sent event stream, as its lines said: the event name, the `id:` line
 * (`cursor`: a position in the stream, not an id of any kind) and the `data`, each absent when the
 * frame has no such line. A comment (a heartbeat) is no frame.
 */
export type SseFrame = {
  event: string | undefined;
  cursor: string | undefined;
  data: string | undefined;
};

/**
 * How many attempts in a row of a reconnecting stream have failed, and when (by
 * `performance.now()`) the first of them did.
 */
export type ReconnectProgress = {
  failures: number;
  failingSince: number | undefined;
};

/** What JSON route `N` (or upload route `N`) answers, parsed with its schema (brands and all). */
export type AnswerOf<N extends JsonRoute | UploadRoute> = RouteOf<N>['response'] extends {
  schema: infer S;
}
  ? S extends z.ZodType
    ? z.output<S>
    : never
  : never;

/** How a stream reconnects after a drop; the defaults are `reconnect.constants.ts`. */
export type ReconnectPolicy = {
  /** How many attempts in a row, without an entry arriving, before the stream is lost; none: only the budget. */
  attempts?: number;
  /** How long attempts in a row may fail before the stream is lost (`RECONNECT_BUDGET_MS` unless set). */
  budgetMs?: number;
  /** Replaces the wait between attempts, for a test that must not sleep. */
  wait?: (params: { ms: number; signal: AbortSignal }) => Promise<void>;
};

/** Where a client with no token reaches a backend, and how. */
export type PublicClientOptions = {
  url: string;
  /** Reaches the backend (the global `fetch` when unset): a test's fake, a proxy. */
  fetch?: typeof fetch;
};

/** What both ways of reaching a backend share. */
type SharedClientOptions = PublicClientOptions & {
  /** How the streams this client's helpers follow reconnect. */
  reconnect?: ReconnectPolicy;
};

/**
 * Where a client reaches a backend, and how: with the backend's token, or through a gateway.
 *
 * With a `token`, it is sent as `Authorization: Bearer <token>` on every private route; never in a
 * URL. `url` is the backend's origin.
 *
 * With `gateway: true`, the client holds no token and sends no `Authorization` header at all: the
 * gateway it reaches holds the token and adds it on its side, and the page proves who it is with
 * the cookie the browser sends to its own origin. `url` is an absolute http(s) URL that may carry a
 * path prefix (`new URL('/api', location.origin).href`), which every route's path follows, and has
 * no user, password, query or fragment. A token with `gateway: true` is a type error, and
 * `createClient` throws `TypeError` for one that gets past the types, and for a `url` that is not
 * allowed, in both cases with a fixed message that names no value.
 */
export type ClientOptions =
  | (SharedClientOptions & { token: string; gateway?: never })
  | (SharedClientOptions & { gateway: true; token?: never });

/** The routes a client with no token may call: those the contract marks `public`, and answer JSON. */
export type PublicJsonRoute = Extract<PublicRouteName, JsonRoute>;
