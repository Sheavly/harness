import type { Gateway } from '@sheavly/web-ui/gateway/gateway.types';
import type { VerifiedServer } from '../chat/chat.types.js';
import type { CliCommand, Streams } from '../command/command.types.js';
import { parseWebArgs } from './web-args.utils.js';
import {
  BACKEND_URL_NOTE,
  NO_OPEN_HINT,
  STOP_HINT,
  UNEXPECTED_ERROR_NOTE,
  WEB_HELP,
  WEB_NAME,
  WEB_SUMMARY,
} from './web.constants.js';
import type {
  OpenBrowser,
  ParseDevServer,
  ProbeDevServer,
  StartGateway,
  StopWatch,
  WebArgs,
} from './web.types.js';

/** What a step gives when a stop came before it settled. */
const STOPPED = Symbol('stopped');

type Stopped = typeof STOPPED;

/**
 * `step`'s result, or `STOPPED` the moment a stop arrives, whichever comes first. A step that is
 * left behind is not awaited again: `Promise.race` has subscribed to it, so its later failure is
 * handled and never reaches `unhandledRejection`.
 */
function untilStopped<T>(params: { step: Promise<T>; stop: StopWatch }): Promise<T | Stopped> {
  return Promise.race([params.step, params.stop.stopped.then((): Stopped => STOPPED)]);
}

/**
 * The `web` command. A dev server named with `--dev-server` is checked first, before anything is
 * looked for: `parseDevServer` refuses an address that is not on this machine and
 * `probeDevServer` fails when nothing answers. Then it finds the running server through
 * `findServer` (its discovery file, proven by its handshake: never `BACKEND_URL`, which gets a
 * note), starts the gateway on 127.0.0.1 with the server's address and token as arguments (the one
 * place the token goes), and shows the page. `--no-open` prints the link with its one-time code
 * for the user to open; otherwise `openBrowser` gets it and nothing prints the code. Either way
 * the address of the gateway is printed, never the token.
 *
 * `watchStop` listens from the start of the command, so a SIGINT, SIGTERM or SIGHUP at any point
 * ends it with exit code 0 and at once: each step before the wait (the dev server probe, the
 * lookup, the browser's opener) is raced against the stop, so the command does not wait for it.
 * The probe is given an `AbortSignal` that the stop fires; the lookup and the opener take none and
 * are left behind, and `exit(0)` then ends the process, so that what they hold cannot keep it alive
 * (a lookup's timers for several seconds). Nothing is printed for a stop (not the failure the
 * abandoned step might still end in), the browser is not opened if it had not been, and the
 * gateway is closed if it had come up. A server not found, a page not built, a dev server that
 * does not answer and a browser that could not be opened throw what the user should be told,
 * which holds no secret, when no stop has come.
 */
export function createWebCommand(params: {
  findServer: (env: NodeJS.ProcessEnv) => Promise<VerifiedServer>;
  startGateway: StartGateway;
  openBrowser: OpenBrowser;
  parseDevServer: ParseDevServer;
  probeDevServer: ProbeDevServer;
  /** The folder of the built page, read only when no dev server is named. */
  clientDir: () => string;
  watchStop: () => StopWatch;
  /** Ends the process now: `cli.ts` gives `process.exit`, a test records the call. */
  exit: (code: number) => void;
  streams: Streams;
}): CliCommand {
  const {
    findServer,
    startGateway,
    openBrowser,
    parseDevServer,
    probeDevServer,
    clientDir,
    watchStop,
    exit,
    streams,
  } = params;

  async function show(args: WebArgs & { launchUrl: string }): Promise<void> {
    if (args.open) {
      await openBrowser({ url: args.launchUrl });

      return;
    }

    streams.out(`${NO_OPEN_HINT}\n${args.launchUrl}\n`);
  }

  async function checkDevServer(params: {
    devServer: string | undefined;
    signal: AbortSignal;
  }): Promise<void> {
    const { devServer, signal } = params;

    if (devServer === undefined) return;

    const { hostHeader } = parseDevServer({ url: devServer });

    await probeDevServer({ hostHeader, signal });
  }

  /**
   * The checks and the lookup, then the gateway; `STOPPED` as soon as a stop comes while one of the
   * first two is running. Neither of them is waited for once the stop has come: the probe is told to
   * give up (`signal`) and the lookup, which takes no signal, is left to settle on its own.
   */
  async function startUp(params: {
    parsed: WebArgs;
    env: NodeJS.ProcessEnv;
    stop: StopWatch;
    signal: AbortSignal;
  }): Promise<Gateway | Stopped> {
    const { parsed, env, stop, signal } = params;
    const checked = await untilStopped({
      step: checkDevServer({ devServer: parsed.devServer, signal }),
      stop,
    });

    if (checked === STOPPED) return STOPPED;

    if (env.BACKEND_URL) streams.err(`${BACKEND_URL_NOTE}\n`);

    const server = await untilStopped({ step: findServer(env), stop });

    if (server === STOPPED) return STOPPED;

    return startGateway({
      backendUrl: server.url,
      token: server.token,
      ...(parsed.devServer === undefined
        ? { clientDir: clientDir() }
        : { devServer: parsed.devServer }),
      // The error's name only: what a request did is not worth a line that could hold a path.
      onUnexpectedError: (error) => {
        streams.err(
          `${UNEXPECTED_ERROR_NOTE} (${error instanceof Error ? error.name : 'Error'})\n`,
        );
      },
    });
  }

  return {
    name: WEB_NAME,
    summary: WEB_SUMMARY,
    help: WEB_HELP,
    run: async ({ args, env }) => {
      const parsed = parseWebArgs(args);
      const stop = watchStop();
      const abort = new AbortController();
      let gateway: Gateway | undefined;
      let interrupted = false;

      // A stop tells the probe to give up: its request is dropped and holds nothing open.
      void stop.stopped.then(() => abort.abort());

      try {
        const started = await startUp({ parsed, env, stop, signal: abort.signal });

        if (started === STOPPED) {
          interrupted = true;

          return;
        }

        gateway = started;

        // A stop that came while the gateway started ends the command here: nothing printed.
        if (stop.requested()) {
          interrupted = true;

          return;
        }

        streams.out(`Sheavly web UI: ${gateway.origin}/\n`);

        if (
          (await untilStopped({
            step: show({ ...parsed, launchUrl: gateway.issueLaunchUrl() }),
            stop,
          })) === STOPPED
        ) {
          interrupted = true;

          return;
        }

        streams.out(`${STOP_HINT}\n`);
        await stop.stopped;
      } catch (caughtError) {
        // What fails as a stop arrives is not news to the user, who asked for the stop.
        if (!stop.requested()) throw caughtError;

        interrupted = true;
      } finally {
        stop.release();
        await gateway?.close();

        // A stop that cut a step short may leave a lookup running that cannot be told to stop (it
        // takes no signal), and its timers would keep the process alive until they run out. It is
        // here, not after the `try`, because a `return` above leaves the function after `finally`.
        if (interrupted) exit(0);
      }
    },
  };
}
