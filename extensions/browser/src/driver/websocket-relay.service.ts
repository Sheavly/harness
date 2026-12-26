import type { Socket } from 'node:net';
import { WebSocket } from 'undici';
import type { Dispatcher } from 'undici';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { NetworkAccess, RequestGuard } from './browser-driver.types.js';
import {
  MAX_QUEUED_MESSAGES,
  MAX_RELAYED_SOCKETS,
  MAX_SOCKET_BACKLOG_BYTES,
  MAX_SOCKET_MESSAGE_BYTES,
  SOCKET_CLOSE_BUSY,
  SOCKET_CLOSE_GRACE_MS,
  SOCKET_CLOSE_FAILED,
  SOCKET_CLOSE_NORMAL,
  SOCKET_CLOSE_REFUSED,
  SOCKET_CLOSE_TOO_BIG,
  SOCKET_CLOSE_UNSENDABLE,
  SOCKET_ACK_BYTES,
  SOCKET_STALL_MS,
} from './websocket.constants.js';
import { PageActionError, UntrackedConnectionError } from './driver.errors.js';
import { bounded } from './driver-timing.helper.js';
import type { OpenSocket, RelayRoute } from './websocket.types.js';

/** The code a close frame may carry: a code that only describes a state is sent as a normal close. */
function sendable(code: number | undefined): number {
  return code === undefined || SOCKET_CLOSE_UNSENDABLE.includes(code) ? SOCKET_CLOSE_NORMAL : code;
}

/** A code a client may close with: 1000, or one of the application codes (3000 to 4999). */
function clientCode(code: number | undefined): number {
  const value = sendable(code);

  return value === SOCKET_CLOSE_NORMAL || (value >= 3000 && value <= 4999)
    ? value
    : SOCKET_CLOSE_NORMAL;
}

function sizeOf(message: string | Buffer | ArrayBuffer): number {
  return typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength;
}

/** The http form of a `ws:` address, which is what the policy and the network know; null for any other. */
function httpFormOf(url: string): string | null {
  if (!URL.canParse(url)) {
    return null;
  }

  const parsed = new URL(url);

  if (parsed.protocol !== 'ws:') {
    return null;
  }

  parsed.protocol = 'http:';

  return parsed.href;
}

/**
 * WebSockets of a page that is on this machine or the local network (a dev server's hot reload),
 * which the browser cannot open itself: the page is given a socket whose other end is a connection
 * made here, through the guard and the pinned network, with the `Origin` of the page and the
 * subprotocols it asked for. Only an address the guard allows, that is local, and that the page
 * may reach (the narrowest document it has run, so a public page gets nothing) is opened; \`wss:\`
 * is never. It bounds what it carries (sockets at once, a message, the queue before the server
 * answers, what waits to be written), passes the close codes both ways, and ends a socket with its
 * page. An address, a message or an error of the server is never put into a close reason.
 */
export class WebSocketRelay {
  private readonly sockets = new Set<OpenSocket>();

  constructor(
    private readonly options: {
      network: NetworkAccess;
      guard: RequestGuard;
      isCurrent: (owner: object) => boolean;
      /** Told of a failure to open a socket: never shown to the page. */
      report: (caughtError: unknown) => void;
      /** How long a page may take to say it took a batch; `SOCKET_STALL_MS` when left out. */
      stallMs?: number;
    },
  ) {}

  /** Ends, at once, every socket of a page. */
  endSocketsOf(owner: object): void {
    for (const socket of [...this.sockets]) {
      if (socket.owner === owner) {
        socket.end();
      }
    }
  }

  /** Ends every socket. */
  endAll(): void {
    for (const socket of [...this.sockets]) {
      socket.end();
    }
  }

  private async refuse(route: RelayRoute, code: number): Promise<void> {
    await route.close({ code }).catch((caughtError: unknown) => caughtError);
  }

  /**
   * Opens the other end of the socket a page asked for, or closes the page's end. What the page
   * sends is taken at once (the page may send the moment its end is open, before the guard has
   * answered) and kept, within bounds, until the other end is open.
   */
  async connect(params: {
    route: RelayRoute;
    owner: object;
    reach: AddressClass;
    origin: string | undefined;
    top: string | undefined;
  }): Promise<void> {
    const { route, owner, reach } = params;
    const target = httpFormOf(route.url());

    if (target === null || this.sockets.size >= MAX_RELAYED_SOCKETS) {
      await this.refuse(route, target === null ? SOCKET_CLOSE_REFUSED : SOCKET_CLOSE_BUSY);

      return;
    }

    const link = new SocketLink({ route, stallMs: this.options.stallMs ?? SOCKET_STALL_MS });

    link.onProblem = (caughtError) => this.options.report(caughtError);
    const entry: OpenSocket = { owner, end: () => link.terminate() };

    // Counted until its connection is really gone, not until the close was asked for.
    link.onGone = () => this.sockets.delete(entry);
    this.sockets.add(entry);

    try {
      const verdict = await this.options.guard({
        url: target,
        kind: 'subresource',
        reach,
        ...(params.top !== undefined && { top: params.top }),
      });

      if (!verdict.allowed || verdict.scope === 'public' || link.done) {
        link.finish(SOCKET_CLOSE_REFUSED);

        return;
      }

      const dispatcher = await this.options.network.dispatcherFor({
        url: new URL(verdict.url),
        signal: link.signal,
        reach,
        onSocket: (socket) => link.track(socket),
      });

      link.dispatcher = dispatcher;

      if (link.done || !this.options.isCurrent(owner)) {
        link.finish(SOCKET_CLOSE_REFUSED);

        return;
      }

      link.attach(
        new WebSocket(verdict.url.replace(/^http:/u, 'ws:'), {
          protocols: route.protocols(),
          dispatcher,
          ...(params.origin !== undefined && { headers: { Origin: params.origin } }),
        }),
      );
    } catch (caughtError) {
      link.finish(SOCKET_CLOSE_FAILED);
      this.options.report(caughtError);
    }
  }
}

/**
 * The two ends of one relayed socket: what the page sends is taken from the moment the link is
 * made, kept within bounds until the server's end is open, and passed on after; what the server
 * sends and the close of either end are passed to the other. It finishes once; its connection is
 * then given `SOCKET_CLOSE_GRACE_MS` to answer the close and is destroyed after, whether the
 * server answered or not (a server that ignores a close does not keep a connection of ours open).
 * What the server sends goes in batches: past one the connection is not read until the page has
 * said it took it, and a page that does not say so in time loses its socket. A connection the
 * network did not hand over cannot be held back or ended, so a socket whose connection is not
 * known is closed before it carries anything.
 */
class SocketLink {
  done = false;
  dispatcher: Dispatcher | undefined;
  onGone: () => void = () => undefined;
  onProblem: (caughtError: unknown) => void = () => undefined;
  private upstream: WebSocket | undefined;
  private opened = false;
  private queued = 0;
  private readonly queue: (string | Buffer)[] = [];
  private readonly control = new AbortController();
  private readonly sockets = new Set<Socket>();
  private gone = false;
  private graceTimer: NodeJS.Timeout | undefined;
  private sent = 0;
  private taken = 0;
  private waiting = false;

  private readonly route: RelayRoute;
  private readonly stallMs: number;

  constructor(params: { route: RelayRoute; stallMs: number }) {
    this.route = params.route;
    this.stallMs = params.stallMs;
    this.route.onMessage((message) => this.fromPage(message));
    this.route.onClose((code) => this.finish(sendable(code)));
  }

  get signal(): AbortSignal {
    return this.control.signal;
  }

  /** Keeps a connection the dispatcher opened for this link, to destroy it when the link is over. */
  track(socket: Socket): void {
    this.sockets.add(socket);

    if (this.done) {
      socket.destroy();
    }
  }

  /** Ends the link with `code`: the page's end is closed, the server's asked to, and the connection given a time to go. */
  finish(code: number): void {
    if (this.done) {
      return;
    }

    this.done = true;
    this.control.abort();
    this.upstream?.close(clientCode(code));
    void this.route.close({ code }).catch((caughtError: unknown) => caughtError);

    if (this.upstream === undefined || this.sockets.size === 0) {
      this.destroyConnection();

      return;
    }

    this.graceTimer = setTimeout(() => this.destroyConnection(), SOCKET_CLOSE_GRACE_MS);
    this.graceTimer.unref();
  }

  /** Ends the link and its connection at once, as when its page or its browser is gone. */
  terminate(): void {
    this.finish(SOCKET_CLOSE_REFUSED);
    this.destroyConnection();
  }

  private destroyConnection(): void {
    if (this.gone) {
      return;
    }

    this.gone = true;
    clearTimeout(this.graceTimer);

    for (const socket of this.sockets) {
      socket.destroy();
    }

    this.sockets.clear();
    void this.dispatcher?.destroy();
    this.onGone();
  }

  /** Connects the server's end, and sends it what the page has sent so far once it is open. */
  attach(upstream: WebSocket): void {
    this.upstream = upstream;
    upstream.binaryType = 'arraybuffer';

    upstream.onopen = () => {
      // A connection that was not handed over cannot be held back or ended: nothing is carried.
      if (this.sockets.size === 0) {
        this.finish(SOCKET_CLOSE_FAILED);
        this.onProblem(new UntrackedConnectionError());

        return;
      }

      this.opened = true;

      for (const message of this.queue.splice(0)) {
        upstream.send(message);
      }
    };

    upstream.onmessage = (event) => this.fromServer(event.data as string | ArrayBuffer);

    upstream.onerror = () => this.finish(SOCKET_CLOSE_FAILED);

    upstream.onclose = (event) => {
      this.finish(sendable(event.code));
      this.destroyConnection();
    };
  }

  private fromServer(data: string | ArrayBuffer): void {
    const size = sizeOf(data);

    if (size > MAX_SOCKET_MESSAGE_BYTES) {
      this.finish(SOCKET_CLOSE_TOO_BIG);

      return;
    }

    this.route.send(typeof data === 'string' ? data : Buffer.from(data));
    this.sent += size;
    this.holdUntilTaken();
  }

  /**
   * Past a batch the page has not yet said it took, stops reading the connection and asks the
   * page to say so: what the server sends is then held back by TCP, and what waits here is at
   * most that batch, however slow the page is.
   */
  private holdUntilTaken(): void {
    if (this.sent - this.taken < SOCKET_ACK_BYTES || this.waiting || this.done) {
      return;
    }

    this.waiting = true;
    this.read(false);
    void this.untilTaken(this.sent);
  }

  /** Waits for the page to take what was sent up to `target`, then reads on; a page that does not in time loses its socket. */
  private async untilTaken(target: number): Promise<void> {
    try {
      await bounded({
        operation: this.route.flush(),
        ms: this.stallMs,
        signal: this.control.signal,
      });
    } catch (caughtError) {
      this.finish(SOCKET_CLOSE_BUSY);

      // A page that stalls, or a link that ended, is expected; anything else is told to the host.
      if (!(caughtError instanceof PageActionError)) {
        this.onProblem(caughtError);
      }

      return;
    }

    this.taken = target;
    this.waiting = false;

    if (this.done) {
      return;
    }

    this.read(true);
    this.holdUntilTaken();
  }

  /** Reads the connection of the server again, or stops reading it. */
  private read(on: boolean): void {
    for (const socket of this.sockets) {
      if (on) {
        socket.resume();
      } else {
        socket.pause();
      }
    }
  }

  private fromPage(message: string | Buffer): void {
    const size = sizeOf(message);

    if (this.done) {
      return;
    }

    if (size > MAX_SOCKET_MESSAGE_BYTES) {
      this.finish(SOCKET_CLOSE_TOO_BIG);

      return;
    }

    if (this.opened && this.upstream) {
      if (this.upstream.bufferedAmount + size > MAX_SOCKET_BACKLOG_BYTES) {
        this.finish(SOCKET_CLOSE_REFUSED);
      } else {
        this.upstream.send(message);
      }

      return;
    }

    this.queued += size;

    if (this.queue.length >= MAX_QUEUED_MESSAGES || this.queued > MAX_SOCKET_BACKLOG_BYTES) {
      this.finish(SOCKET_CLOSE_REFUSED);

      return;
    }

    this.queue.push(message);
  }
}
