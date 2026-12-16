import { randomBytes } from 'node:crypto';
import { BackendTarget } from '../proxy/backend-target.service.js';
import { SessionStore } from '../session/session.service.js';
import { loadStaticManifest } from '../static-files/static-files.helper.js';
import { resolveLimits } from './gateway-limits.utils.js';
import { DEFAULT_SWEEP_INTERVAL_MS, LAUNCH_FRAGMENT_KEY } from './gateway.constants.js';
import { GatewayServer } from './gateway.service.js';
import type { Gateway, GatewayOptions } from './gateway.types.js';
import { LiveStreams } from './live-streams.service.js';
import { reportSafely } from './report-unexpected.helper.js';

/**
 * Starts the web UI gateway on 127.0.0.1, on a port the system picks, in front of the backend at
 * `backendUrl`. The page and the token never meet: the browser gets the built page and, after it
 * trades the one-time code, a session cookie; the token is held by the backend target inside and
 * goes nowhere but the backend. Every request runs the checks, then the session, then its route.
 *
 * It takes everything as arguments and reads no environment, no file but the built page and no
 * discovery file: the caller proves the backend (its handshake) before it passes the token.
 * @throws BackendTargetError when `backendUrl` is not an `http` URL on this machine, or the token
 * is empty; ClientNotBuiltError when the page is not built; GatewayStartError when it cannot
 * listen. Nothing listens when any of them is thrown.
 */
export async function startGateway(options: GatewayOptions): Promise<Gateway> {
  const target = new BackendTarget({ url: options.backendUrl, token: options.token });
  const manifest = await loadStaticManifest({ clientDir: options.clientDir });
  const store = new SessionStore({
    now: options.now ?? (() => performance.now()),
    randomBytes: options.randomBytes ?? randomBytes,
  });
  const limits = resolveLimits(options.limits);
  const gateway = new GatewayServer({
    parts: {
      store,
      manifest,
      target,
      streams: new LiveStreams(),
      limits: limits.proxy,
      // Every call site reports through this one, so a callback that throws cannot take the
      // process down from any of them.
      onUnexpectedError: (error) => {
        reportSafely({ report: options.onUnexpectedError, error });
      },
    },
    sweepEveryMs: options.sweepEveryMs ?? DEFAULT_SWEEP_INTERVAL_MS,
    limits: limits.server,
  });

  await gateway.listen();

  return {
    origin: gateway.origin,
    bound: gateway.bound,
    issueLaunchUrl: () => `${gateway.origin}/#${LAUNCH_FRAGMENT_KEY}=${store.issueCode()}`,
    close: () => gateway.close(),
  };
}
