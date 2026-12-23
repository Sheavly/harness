import type { Page } from 'playwright-core';
import type { DriverLimits } from './browser-driver.types.js';

/** What a page needs from the browser it belongs to. */
export type PageHost = {
  limits: DriverLimits;
  /** A new page of the browser, made under its own watch. */
  newPage: () => Promise<Page>;
  /** Lets a call finish on its own: its failure is reported, never thrown. */
  settle: (operation: Promise<unknown>) => void;
  /** Reports a failure inside the browser that no call is waiting on. */
  report: (caughtError: unknown) => void;
};
