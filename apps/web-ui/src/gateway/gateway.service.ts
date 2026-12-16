import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { GatewayStartError } from '../errors/gateway.errors.js';
import { LISTEN_ADDRESS, LISTEN_FAILED_MESSAGE, LISTEN_PORT } from './gateway.constants.js';
import type { BoundAddress, HandlerParts, ServerLimits } from './gateway.types.js';
import { createRequestHandler, createUpgradeHandler } from './request-handler.helper.js';

/**
 * The listener: one `node:http` server on 127.0.0.1 and a free port, with the request pipeline
 * behind it. It owns what has a lifetime (the socket, the sweep timer, the open streams and the
 * sessions) and ends all of it in `close`. It answers no upgrade unless it was started with a dev
 * server, and then only the hot-update socket, after the checks and a session: the connection is
 * dropped otherwise, so no protocol the checks never saw can start on it. A CONNECT is dropped by
 * Node itself, which destroys the socket of a CONNECT nothing listens for.
 */
export class GatewayServer {
  readonly #server: Server;
  readonly #parts: Omit<HandlerParts, 'port'>;
  readonly #sweepEveryMs: number;
  #bound: BoundAddress = { address: '', family: '', port: 0 };
  #sweeper: NodeJS.Timeout | undefined;
  #closing: Promise<void> | undefined;

  constructor(params: {
    parts: Omit<HandlerParts, 'port'>;
    sweepEveryMs: number;
    limits: ServerLimits;
  }) {
    const { limits } = params;
    const handler = createRequestHandler({ ...params.parts, port: () => this.#bound.port });

    this.#parts = params.parts;
    this.#sweepEveryMs = params.sweepEveryMs;
    this.#server = createServer(
      {
        headersTimeout: limits.headersTimeoutMs,
        requestTimeout: limits.requestTimeoutMs,
        keepAliveTimeout: limits.keepAliveTimeoutMs,
        connectionsCheckingInterval: limits.connectionsCheckIntervalMs,
      },
      handler,
    );
    this.#server.maxHeadersCount = limits.maxHeadersCount;
    this.#server.on(
      'upgrade',
      createUpgradeHandler({ ...params.parts, port: () => this.#bound.port }),
    );
    // With a listener for `Expect: 100-continue`, Node sends no `100 Continue` by itself: the
    // handler does, and only for a request that passed its checks.
    this.#server.on('checkContinue', handler);
  }

  /**
   * Starts listening on 127.0.0.1, port chosen by the system.
   * @throws GatewayStartError when the system refuses; it names no address.
   */
  async listen(): Promise<void> {
    await new Promise<void>((resolve, reject) => {
      this.#server.once('error', (error) => {
        reject(new GatewayStartError(LISTEN_FAILED_MESSAGE, { cause: error }));
      });
      this.#server.listen({ host: LISTEN_ADDRESS, port: LISTEN_PORT }, resolve);
    });

    this.#server.removeAllListeners('error');
    this.#server.on('error', (error) => this.#parts.onUnexpectedError(error));
    const { address, family, port } = this.#server.address() as AddressInfo;

    this.#bound = { address, family, port };
    this.#sweeper = setInterval(() => this.#sweep(), this.#sweepEveryMs).unref();
  }

  /** What the socket is bound to, as the system reports it, once listening. */
  get bound(): BoundAddress {
    return this.#bound;
  }

  /** `http://<address>:<port>` of the socket as it is really bound, once listening. */
  get origin(): string {
    return `http://${this.#bound.address}:${this.#bound.port}`;
  }

  /**
   * Stops listening, drops every connection, ends every stream, forgets every session and the
   * code. Safe to call more than once; resolves when the socket is closed.
   */
  close(): Promise<void> {
    this.#closing ??= this.#shutDown();

    return this.#closing;
  }

  async #shutDown(): Promise<void> {
    if (this.#sweeper !== undefined) clearInterval(this.#sweeper);

    this.#parts.streams.endAll();
    this.#parts.store.clear();
    this.#server.closeAllConnections();
    await new Promise<void>((resolve) => {
      this.#server.close(() => resolve());
    });
  }

  /** Ends the streams of ended sessions first (an open stream keeps its session in use), then the rest. */
  #sweep(): void {
    this.#parts.streams.endUnlessSessionLives({ store: this.#parts.store });
    this.#parts.store.sweepExpired();
  }
}
