import type { z } from 'zod';
import type { API_ROUTES } from './api.constants.js';

/** Every route of the API, by its name in `API_ROUTES`. */
export type RouteName = keyof typeof API_ROUTES;

/** A route's body as its schema parsed it; `never` for a route that takes none. */
export type RouteBody<N extends RouteName> = (typeof API_ROUTES)[N] extends { body: z.ZodType }
  ? z.output<(typeof API_ROUTES)[N]['body']>
  : never;

/**
 * What a route answers on success: JSON in `schema`, nothing (`204`), or a server-sent event
 * stream whose every frame's data is one `stream` value; its frames carry no `id`, so a client
 * resumes with what its request body says. A route that serves a file answers `bytes`: the file
 * itself, its `Content-Type` the stored one, never JSON. A route that serves live frames answers
 * `frames`: an `application/octet-stream` body of length-prefixed frames (see `encodeLiveFrame`),
 * the JSON header of each validated by this schema, never server-sent events.
 */
export type ApiResponse =
  | { status: 200 | 201; schema: z.ZodType }
  | { status: 200; bytes: true }
  | { status: 204 }
  | { status: 200; stream: z.ZodType }
  | { status: 200; frames: z.ZodType };

/**
 * How a route's method follows from what it does, so no client or proxy guesses wrong: a read is
 * safe to retry, a change isn't. A read without input is `get`; a read with input is `query`,
 * its input a typed body (RFC 10008), never a query string or a `post`; a change is `post`,
 * `put` (setting a value: twice is once) or `delete`.
 */
type ApiEffect =
  | { effect: 'read'; method: 'get'; body?: never; rawBody?: never }
  | { effect: 'read'; method: 'query'; body: z.ZodType; rawBody?: never }
  | { effect: 'change'; method: 'post' | 'put' | 'delete'; body?: z.ZodType; rawBody?: never }
  | { effect: 'change'; method: 'post' | 'put'; body?: never; rawBody: RawBody };

/**
 * A request body that is a file's bytes, not JSON: its `Content-Type` is the file's, its metadata
 * (`query`) is in the URL, and the server reads at most `maxBytes` of it, counted while it
 * streams (and from `Content-Length` before the first byte), answering `payload_too_large` past it.
 */
export type RawBody = { maxBytes: number; query: z.ZodObject };

/**
 * One route of the harness's HTTP API: what a server implements and a client calls. `path` uses
 * OpenAPI's `{param}` form; its params are strings. A route needs the bearer token unless it is
 * `public`, and fails with a `ServerError` body.
 */
export type ApiRoute = ApiEffect & {
  path: string;
  summary: string;
  response: ApiResponse;
  /**
   * Absent: the route needs the bearer token. `true`: it answers without one. Only a route that
   * identifies the server may be public, and a public route has no path parameters.
   */
  public?: true;
};

/** The routes that answer without a token: those whose `public` is `true`. */
export type PublicRouteName = {
  [N in RouteName]: (typeof API_ROUTES)[N] extends { public: true } ? N : never;
}[RouteName];

/** The API as an OpenAPI 3.2 document: the routes, and the contract's schemas as components. */
export type OpenApiDocument = {
  openapi: string;
  info: { title: string; version: string };
  paths: Record<string, Record<string, unknown>>;
  components: {
    schemas: Record<string, z.core.JSONSchema.BaseSchema>;
    securitySchemes: Record<string, unknown>;
  };
  security: Record<string, string[]>[];
};
