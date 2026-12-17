import type { Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';

/** A drawn view a test acts on: `interact` performs a gesture on its controls, `sent` is what reached the action port. */
export type ActedView = Mounted & Required<Pick<Mounted, 'interact' | 'sent'>>;

/** A request or an upgrade the fake dev server got, as it arrived. */
export type DevServerSeen = {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  rawHeaders: string[];
};

/** What a browser's `fetch` sent to the gateway and what came back, for a test that scans both. */
export type BrowserExchange = {
  url: string;
  method: string;
  headers: Headers;
  status: number;
  responseHeaders: Headers;
  responseBody: string;
};

/** One request the page made, in the order it made them. */
export type ShellCall = {
  url: URL;
  method: string;
  headers: Headers;
  body: string | undefined;
  credentials: RequestCredentials | undefined;
  redirect: RequestRedirect | undefined;
};
