/** The header the route adds to a request it lets the browser make through the proxy. */
export const TICKET_HEADER = 'x-sheavly-ticket';

/**
 * The kinds of request a local page makes that are streamed through the proxy rather than buffered
 * in Node: what can be a long answer (an event stream, a long poll, a streamed body).
 */
export const STREAMED_RESOURCE_TYPES: readonly string[] = ['fetch', 'xhr', 'eventsource'];

/** How long a streamed response may be silent, from the server, before it is closed. */
export const STREAM_IDLE_MS = 5 * 60 * 1000;

/** The most streams one browser has open at once; the next is refused until one ends. */
export const MAX_CONCURRENT_STREAMS = 16;

/** The span in which the bytes of one stream are counted against the limit of the browser. */
export const STREAM_WINDOW_MS = 10_000;

/** The most bytes of a request body the proxy takes: a body is read whole, so it can be sent again. */
export const MAX_STREAM_REQUEST_BYTES = 8 * 1024 * 1024;

/** How long a ticket may wait for the browser to use it. */
export const TICKET_TTL_MS = 15_000;

/** The most tickets that wait for the browser at once: a page cannot make the proxy hold more. */
export const MAX_PENDING_TICKETS = 256;

/** The largest request line and headers the proxy reads, in bytes. */
export const PROXY_MAX_HEADER_BYTES = 32 * 1024;

/** The most connections the proxy keeps open: the browser opens a few per address. */
export const PROXY_MAX_CONNECTIONS = 128;

/** How long a connection may stay silent before it has sent its headers: the browser sends them at once. */
export const PROXY_HEADERS_TIMEOUT_MS = 5000;

/**
 * The most connections that have not yet shown a ticket: the browser's own show one with their
 * first request. Past it the oldest of them is dropped, so another process on this machine that
 * opens connections and says nothing cannot take the places the browser needs.
 */
export const MAX_UNTICKETED_CONNECTIONS = 32;

/** How long the proxy waits for a whole request from the browser. */
export const PROXY_REQUEST_TIMEOUT_MS = 30_000;

/** Hop-by-hop request headers the proxy never passes on, besides the ones every request drops. */
export const PROXY_DROPPED_REQUEST_HEADERS: readonly string[] = [
  'proxy-connection',
  'proxy-authorization',
  'te',
  'trailer',
  TICKET_HEADER,
];

/** Response headers that belong to the connection to the server, never to the one to the browser. */
export const PROXY_DROPPED_RESPONSE_HEADERS: readonly string[] = [
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'trailer',
  'te',
];
