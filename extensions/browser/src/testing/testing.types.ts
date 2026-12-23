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

/** A real browser, its one page, and the local server it is pointed at, for one test file. */
export type RealWorld = {
  readonly server: PageServer;
  readonly browser: DriverBrowser;
  readonly page: DriverPage;
  readonly profileDir: string;
  /** Every failure the browser reported that no call was waiting on. */
  readonly problems: unknown[];
};
