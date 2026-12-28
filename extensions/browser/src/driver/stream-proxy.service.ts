import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { pipeline } from 'node:stream/promises';
import { now } from '@sheavly/core/clock/clock.helper';
import { DROPPED_REQUEST_HEADERS } from './driver.constants.js';
import { StreamRefusedError } from './driver.errors.js';
import { sameAddress } from './same-address.utils.js';
import {
  MAX_CONCURRENT_STREAMS,
  MAX_PENDING_TICKETS,
  MAX_STREAM_REQUEST_BYTES,
  MAX_UNTICKETED_CONNECTIONS,
  PROXY_DROPPED_REQUEST_HEADERS,
  PROXY_HEADERS_TIMEOUT_MS,
  PROXY_MAX_CONNECTIONS,
  PROXY_MAX_HEADER_BYTES,
  PROXY_REQUEST_TIMEOUT_MS,
  STREAM_IDLE_MS,
  TICKET_HEADER,
  TICKET_TTL_MS,
} from './stream.constants.js';
import type {
  ActiveStream,
  StreamedResponse,
  StreamProxyOptions,
  StreamTicket,
} from './stream.types.js';
import { bodySteps, responseHeaders } from './streamed-body.helper.js';
import { fetchStreamed } from './streamed-hops.helper.js';

/**
 * The only listening socket of the extension: a proxy on the loopback address that the browser is
 * started with. It forwards nothing without a ticket: a ticket is made by the route for exactly one
 * request (its method and address), is used once, expires, and belongs to a page that must still be
 * current. It never tunnels (`CONNECT`) and never upgrades, never forwards to itself, and bounds
 * what it carries: streams at once, a silence, the bytes of a window and the body of a request.
 * It logs nothing: a request it refuses is only counted.
 */
export class StreamProxy {
  port = 0;
  private readonly server: Server;
  private readonly tickets = new Map<string, { ticket: StreamTicket; expires: number }>();
  private readonly active = new Set<ActiveStream>();
  private refused = 0;
  /** Connections that have not yet shown a ticket, oldest first. */
  private readonly unticketed = new Set<Socket>();

  constructor(private readonly options: StreamProxyOptions) {
    this.server = createServer(
      {
        maxHeaderSize: PROXY_MAX_HEADER_BYTES,
        requestTimeout: PROXY_REQUEST_TIMEOUT_MS,
        headersTimeout: PROXY_HEADERS_TIMEOUT_MS,
        keepAliveTimeout: PROXY_HEADERS_TIMEOUT_MS,
        // The server looks for connections past that time at this interval (30 s by default).
        connectionsCheckingInterval: 1000,
      },
      (request, response) => {
        void this.handle(request, response);
      },
    );
    this.server.maxConnections = PROXY_MAX_CONNECTIONS;
    this.server.on('connection', (socket) => this.admit(socket));
    // A socket the server hands over (a tunnel, an upgrade) has no error handler of its own: the
    // browser resetting it would otherwise be an uncaught error of the whole process.
    this.server.on('connect', (_request, socket) => {
      this.refused += 1;
      socket.on('error', () => socket.destroy());
      socket.end('HTTP/1.1 403 Forbidden\r\nconnection: close\r\n\r\n');
    });
    this.server.on('upgrade', (_request, socket) => {
      this.refused += 1;
      socket.on('error', () => socket.destroy());
      socket.destroy();
    });
    this.server.on('clientError', (_error, socket) => {
      socket.destroy();
    });
  }

  /**
   * A new connection is one that has shown no ticket yet. Only so many may be waiting at once: the
   * oldest of them is dropped for the next, so connections that say nothing never fill the proxy.
   */
  private admit(socket: Socket): void {
    socket.on('error', () => socket.destroy());
    this.unticketed.add(socket);
    socket.on('close', () => this.unticketed.delete(socket));

    for (const oldest of this.unticketed) {
      if (this.unticketed.size <= MAX_UNTICKETED_CONNECTIONS) {
        break;
      }

      oldest.destroy();
      this.unticketed.delete(oldest);
    }
  }

  /** Starts listening on the loopback address, on a port the system chooses. */
  async start(): Promise<void> {
    await new Promise<void>((resolve) => {
      this.server.listen(0, '127.0.0.1', () => resolve());
    });

    const address = this.server.address();

    this.port = typeof address === 'object' && address !== null ? address.port : 0;
  }

  /** How many requests were refused (a number only: no address is ever kept). */
  refusedCount(): number {
    return this.refused;
  }

  /** A ticket for one request, or null when the proxy already holds as many as it may. */
  issue(ticket: StreamTicket): string | null {
    const at = now();

    for (const [id, held] of this.tickets) {
      if (held.expires < at) {
        this.tickets.delete(id);
      }
    }

    if (this.tickets.size >= MAX_PENDING_TICKETS) {
      return null;
    }

    const id = randomBytes(16).toString('hex');

    this.tickets.set(id, { ticket, expires: at + TICKET_TTL_MS });

    return id;
  }

  /** Ends, at once, every stream of a page and forgets its tickets: a retired page keeps neither. */
  endStreamsOf(owner: object): void {
    for (const [id, held] of this.tickets) {
      if (held.ticket.owner === owner) {
        this.tickets.delete(id);
      }
    }

    for (const stream of [...this.active]) {
      if (stream.owner === owner) {
        stream.end();
      }
    }
  }

  /** Stops listening and ends every stream. */
  async stop(): Promise<void> {
    this.tickets.clear();

    for (const stream of [...this.active]) {
      stream.end();
    }

    this.server.closeAllConnections();
    await new Promise<void>((resolve) => {
      this.server.close(() => resolve());
    });
  }

  /** The ticket a request carries, spent by being looked at, when it is good for this very request. */
  private redeem(request: IncomingMessage): StreamTicket | null {
    const id = request.headers[TICKET_HEADER];
    const held = typeof id === 'string' ? this.tickets.get(id) : undefined;

    if (typeof id === 'string') {
      this.tickets.delete(id);
    }

    if (!held || held.expires < now()) {
      return null;
    }

    const { ticket } = held;
    const exact =
      ticket.method === request.method &&
      sameAddress({ first: ticket.url, second: request.url ?? '' });

    if (!exact || !this.options.isCurrent(ticket.owner)) {
      return null;
    }

    // The browser's own connection: it showed a ticket, and no longer counts against the idle ones.
    this.unticketed.delete(request.socket);

    return ticket;
  }

  private refuse(response: ServerResponse, status: number): void {
    this.refused += 1;

    if (!response.headersSent) {
      response.writeHead(status, { connection: 'close', 'content-length': '0' });
    }

    response.end();
  }

  /** What the browser sent, for the server: no connection headers, no ticket, no coding it asked for. */
  private forwardedHeaders(request: IncomingMessage): Record<string, string> {
    const dropped = [...DROPPED_REQUEST_HEADERS, ...PROXY_DROPPED_REQUEST_HEADERS];

    return Object.fromEntries(
      Object.entries(request.headers).flatMap(([name, value]) => {
        if (dropped.includes(name) || value === undefined) {
          return [];
        }

        return [[name, Array.isArray(value) ? value.join(', ') : value]];
      }),
    );
  }

  /** The body of a request, read whole up to a limit so a redirect can send it again. */
  private async readBody(request: IncomingMessage): Promise<Buffer | null> {
    if (['GET', 'HEAD'].includes(request.method ?? 'GET')) {
      return null;
    }

    const chunks: Buffer[] = [];
    let total = 0;

    for await (const chunk of request as AsyncIterable<Buffer>) {
      total += chunk.byteLength;

      if (total > MAX_STREAM_REQUEST_BYTES) {
        throw new StreamRefusedError();
      }

      chunks.push(chunk);
    }

    return total === 0 ? null : Buffer.concat(chunks);
  }

  /** Gives the answer to the browser as it comes, with the silence timer and the limits on it. */
  private async send(params: {
    answer: StreamedResponse;
    response: ServerResponse;
    signal: AbortSignal;
  }): Promise<void> {
    const { answer, response, signal } = params;
    const { steps, decoded } = bodySteps({
      body: answer.body,
      coding: answer.headers['content-encoding'],
      maxBytes: this.options.limits.maxResponseBytes,
    });
    let silence: NodeJS.Timeout | undefined;
    const listen = () => {
      clearTimeout(silence);
      silence = setTimeout(
        () => answer.body.destroy(new StreamRefusedError()),
        this.options.idleMs ?? STREAM_IDLE_MS,
      );
    };

    response.writeHead(answer.status, responseHeaders({ headers: answer.headers, decoded }));
    answer.body.on('data', listen);
    listen();

    try {
      await pipeline(answer.body, ...steps, response, { signal });
    } finally {
      clearTimeout(silence);
      await answer.release();
    }
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const ticket = this.redeem(request);

    if (ticket === null) {
      this.refuse(response, 403);

      return;
    }

    if (this.active.size >= MAX_CONCURRENT_STREAMS) {
      this.refuse(response, 503);

      return;
    }

    const control = new AbortController();
    const stream: ActiveStream = {
      owner: ticket.owner,
      end: () => {
        control.abort();
        response.destroy();
      },
    };

    this.active.add(stream);
    // The browser went away (the page aborted, closed or was retired): so does the server's side.
    response.on('close', () => {
      this.active.delete(stream);
      control.abort();
    });

    try {
      const body = await this.readBody(request);
      const answer = await fetchStreamed({
        ticket,
        body,
        headers: this.forwardedHeaders(request),
        options: this.options,
        selfPort: this.port,
        signal: control.signal,
      });

      await this.send({ answer, response, signal: control.signal });
    } catch (caughtError) {
      if (response.headersSent) {
        response.destroy();
      } else {
        this.refuse(response, caughtError instanceof StreamRefusedError ? 403 : 502);
      }
    }
  }
}
