import type { IncomingMessage, Server } from 'node:http';
import type { ServerType } from '@hono/node-server';
import { ServerAlreadyListeningError, UnsupportedServerError } from '../errors/listen.errors.js';
import {
  CONNECTIONS_CHECK_INTERVAL_MS,
  HEADERS_TIMEOUT_MS,
  REQUEST_TIMEOUT_MS,
  UPLOAD_PATH_PATTERN,
  UPLOAD_REQUEST_TIMEOUT_MS,
} from './listen.constants.js';

/**
 * Ends the request of `req` with a `408`, as Node's own request timeout does, unless it has been
 * received in full by then.
 */
function refuseUnfinished(req: IncomingMessage): void {
  if (req.complete) return;

  req.socket.end('HTTP/1.1 408 Request Timeout\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  req.socket.destroySoon();
}

/**
 * Holds every request but an upload to `requestTimeoutMs`, which Node's one server-wide timeout
 * cannot: Node's is raised to the upload's, and this timer, started when the request's headers are
 * in, ends any other request still unfinished at `requestTimeoutMs`, with the same `408` Node sends.
 */
function limitOtherRequests(params: { server: Server; requestTimeoutMs: number }): void {
  const { server, requestTimeoutMs } = params;

  server.on('request', (req, res) => {
    if (req.method === 'POST' && UPLOAD_PATH_PATTERN.test((req.url ?? '').split('?')[0] ?? '')) {
      return;
    }

    const timer = setTimeout(() => refuseUnfinished(req), requestTimeoutMs);

    // A response that has ended (or a socket that closed) no longer needs the check.
    res.once('close', () => clearTimeout(timer));
  });
}

/**
 * Bounds how long a client may take to send a request: the whole request (`requestTimeout`) and its
 * headers (`headersTimeout`). Node closes a connection that exceeds either, so a slow or stalled
 * body holds a connection for seconds, not minutes. The whole-request limit is `requestTimeoutMs`
 * for every route but the upload of a file, which has `uploadRequestTimeoutMs` (a 32 MiB body
 * needs longer): Node's timeout is set to the longer one and the others are held to the shorter
 * by `limitOtherRequests`. The limits apply to receiving the request; a response that stays open
 * (an event stream) is unaffected. Node only looks for expired connections every
 * `connectionsCheckingInterval`, so that is set too, or a limit would take up to 30 s longer.
 * Changes `server` in place and must run before it listens: throws `ServerAlreadyListeningError`
 * for one that already does, and `UnsupportedServerError` for a server that has no such options.
 */
export function configureServerTimeouts(params: {
  server: ServerType;
  requestTimeoutMs?: number;
  uploadRequestTimeoutMs?: number;
  headersTimeoutMs?: number;
  checkIntervalMs?: number;
}): void {
  const {
    server,
    requestTimeoutMs = REQUEST_TIMEOUT_MS,
    uploadRequestTimeoutMs = UPLOAD_REQUEST_TIMEOUT_MS,
    headersTimeoutMs = HEADERS_TIMEOUT_MS,
    checkIntervalMs = CONNECTIONS_CHECK_INTERVAL_MS,
  } = params;

  if (!('requestTimeout' in server)) throw new UnsupportedServerError();

  // The check interval only takes effect when the check timer is created at `listen`.
  if (server.listening) throw new ServerAlreadyListeningError();

  server.requestTimeout = Math.max(requestTimeoutMs, uploadRequestTimeoutMs);
  server.headersTimeout = headersTimeoutMs;
  limitOtherRequests({ server, requestTimeoutMs });
  // Node reads this property when the server starts listening; @types/node only types it as an
  // option of `createServer`.
  Object.assign(server, { connectionsCheckingInterval: checkIntervalMs });
}
