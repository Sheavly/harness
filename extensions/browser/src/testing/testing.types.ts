import type { DriverBrowser, DriverPage } from '../driver/browser-driver.types.js';

/** A local web server that counts what it is asked for, by path. */
export type PageServer = {
  port: number;
  /** Every path asked for, in order, query included. */
  hits: string[];
  /** Every WebSocket upgrade asked for. */
  upgrades: string[];
  /** How many connections were opened to the server, by anyone. */
  connections: () => number;
  /** The address of `path` under a public-looking name that `loopbackNetwork` leads here. */
  url: (path: string) => string;
  /** The address of `path` as the machine itself, which the policy refuses. */
  localUrl: (path: string) => string;
  close: () => Promise<void>;
};

/** A WebSocket server that never answers a frame or closes a connection, and what it holds open. */
export type RawSocketServer = {
  port: number;
  /** How many connections it still holds open: one that its other end destroyed is not counted. */
  alive: () => number;
  /** How many connections were upgraded, in all. */
  connections: () => number;
  /** How many bytes it has written to the connections, when it was asked to push. */
  pushed: () => number;
  close: () => Promise<void>;
};

/** Another process that opens connections to a port over and over, until it is stopped. */
export type SocketFlood = {
  stop: () => Promise<void>;
};

/** A UDP socket and a TCP server on one loopback port that count what reaches them. */
export type DecoySockets = {
  port: number;
  /** How many datagrams the UDP socket received. */
  udpPackets: () => number;
  /** How many connections the TCP server accepted. */
  tcpConnections: () => number;
  close: () => Promise<void>;
};

/** A real browser with one page and nothing of the driver's request serving, for one test. */
export type RawChrome = {
  /** How many requests the browser's proxy has refused (it carries none without a ticket). */
  refusedByProxy: () => number;
  profileDir: string;
  goto: (url: string) => Promise<void>;
  /** Runs a script in the page and gives back what it returned. */
  evaluate: (script: string) => Promise<unknown>;
  close: () => Promise<void>;
};

/** A real browser, its one page, and the local server it is pointed at, for one test file. */
export type RealWorld = {
  readonly server: PageServer;
  readonly browser: DriverBrowser;
  readonly page: DriverPage;
  readonly profileDir: string;
  /** Every failure the browser reported that no call was waiting on. */
  readonly problems: unknown[];
};

/** One event the logging page saw: what the page itself could tell of a pointer, a finger or a key. */
export type LoggedEvent = {
  type: string;
  /** Milliseconds since the page started, as the page's own clock says. */
  t: number;
  x?: number;
  y?: number;
  button?: number;
  shift?: boolean;
  key?: string;
  deltaX?: number;
  deltaY?: number;
  pointerType?: string;
  /** Where each finger is, for a touch event. */
  touches?: [number, number][];
};
