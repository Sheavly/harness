import type { EventEmitter } from 'node:events';
import type { Gateway, GatewayOptions } from '@sheavly/web-ui/gateway/gateway.types';

/** Starts the gateway: `startGateway` of the web UI, passed in so a test can start the real one. */
export type StartGateway = (options: GatewayOptions) => Promise<Gateway>;

/** Opens `url` in the user's browser, or throws a `WebError` saying it could not. */
export type OpenBrowser = (params: { url: string }) => Promise<void>;

/** What an opener program is, as far as the opener of the browser needs to watch it. */
export type OpenerChild = Pick<EventEmitter, 'once'> & { unref: () => void };

/** `child_process.spawn`, narrowed to the one way the opener calls it: never through a shell. */
export type SpawnOpener = (
  program: string,
  args: readonly string[],
  options: {
    shell: false;
    detached: true;
    stdio: 'ignore';
    windowsHide: true;
    env: NodeJS.ProcessEnv;
  },
) => OpenerChild;

/**
 * A wait for the end of the command: `stopped` settles on SIGINT, SIGTERM or SIGHUP, `requested`
 * says whether one has come, and `release` stops listening.
 */
export type StopWatch = {
  stopped: Promise<void>;
  requested: () => boolean;
  release: () => void;
};

/**
 * The address of a dev server, checked: `parseDevServerUrl` of the web UI, passed in. It throws the
 * web UI's own error, which names no value, for a URL that is not an `http` URL with a port on this
 * machine and nothing else.
 */
export type ParseDevServer = (params: { url: string }) => { hostHeader: string };

/**
 * Fails with a `WebError` unless the dev server at `hostHeader` answers; gives up, with the same
 * error, when `signal` aborts.
 */
export type ProbeDevServer = (params: {
  hostHeader: string;
  signal?: AbortSignal;
}) => Promise<void>;

/** The arguments after `web`, read. */
export type WebArgs = { open: boolean; devServer: string | undefined };
