import type { Page, WebSocketRoute } from 'playwright-core';
import type { AddressClass } from '../url-policy/url-policy.types.js';
import type { DocumentFloor } from './document-floor.service.js';
import type { DriverLimits, RequestGuard } from './browser-driver.types.js';

/** What a page needs from the browser it belongs to. */
export type PageHost = {
  limits: DriverLimits;
  /** Decides an address before the page is sent to it, whatever sent it. */
  guard: RequestGuard;
  /** Closes every window of the browser that no page of the driver holds as its current one. */
  closeForeignWindows: () => void;
  /** Ends, at once, what a page has open through the proxy: its streams and its tickets. */
  endStreamsOf: (page: Page) => void;
  /** Gives a WebSocket of `page` its other end, or closes it: see `WebSocketRelay`. */
  relaySocket: (params: { page: Page; route: WebSocketRoute }) => void;
  /** A new page of the browser, made under its own watch. */
  newPage: () => Promise<Page>;
  /** Lets a call finish on its own: its failure is reported, never thrown. */
  settle: (operation: Promise<unknown>) => void;
  /** Reports a failure inside the browser that no call is waiting on. */
  report: (caughtError: unknown) => void;
};

/** The page of the driver a request belongs to: what attributes it. */
export type RequestOwner = {
  floor: DocumentFloor;
  /** How far the agent's own navigation to this request may reach, when it is that. */
  drivenReach: (params: {
    url: string;
    method: string;
    hasBody: boolean;
  }) => AddressClass | undefined;
};

/** What the browser tells about the moment a request is routed. */
export type RequestSources = {
  /** The page of the driver that holds `page` as its current one, or none: a retired page, a popup. */
  ownerOf: (page: Page) => RequestOwner | undefined;
  /** A document that no page can be named for has come to run: every page's floor takes it. */
  noteEverywhere: (url: string) => void;
};
