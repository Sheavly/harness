import type { ReactNode } from 'react';

/**
 * What the page takes from the browser, as arguments, so a test gives it fakes: where the page is,
 * the launch code the address held (answered once), and the one `fetch` every request goes through.
 */
export type ShellEnvironment = {
  location: Pick<Location, 'origin'>;
  takeLaunchCode: () => string | undefined;
  fetch: typeof fetch;
};

/** What trading the launch code came to. `none`: the address held no code (a reload, a bookmark). */
export type ExchangeResult = 'none' | 'accepted' | 'refused' | 'unreachable';

/** What the page knows about the server, which is all it shows. */
export type ServerStatus =
  | { kind: 'loading' }
  | { kind: 'ready'; serverVersion: string; protocolVersion: string }
  | { kind: 'link-used' }
  | { kind: 'no-session' }
  | { kind: 'unreachable' };

/** The props of `App`: how to find out the server's status, called once when it shows. */
export type AppProps = {
  loadStatus: () => Promise<ServerStatus>;
  /** What the page draws once the server has answered: the conversations. Nothing when absent. */
  renderReady?: () => ReactNode;
};

/** The props of `ServerStatusText`. */
export type ServerStatusTextProps = {
  status: ServerStatus;
};
