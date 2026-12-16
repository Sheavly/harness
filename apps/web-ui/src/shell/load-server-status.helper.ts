import { createClient } from '@sheavly/client/client/client.helper';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import { exchangeLaunchCode } from './exchange-code.helper.js';
import { API_PATH, MAX_VERSION_LENGTH, REFUSED_STATUS } from './shell.constants.js';
import type { ServerStatus, ShellEnvironment } from './shell.types.js';

/** The server's versions through the gateway, or why they could not be had. */
async function readServerVersions(params: { env: ShellEnvironment }): Promise<ServerStatus> {
  const { env } = params;

  try {
    // A gateway client holds no token and sends no Authorization header: the gateway adds it, and
    // the browser sends the session cookie to this origin by itself.
    const client = createClient({
      url: new URL(API_PATH, env.location.origin).href,
      gateway: true,
      fetch: env.fetch,
    });
    const health = await client.call('getHealth', {});

    // Parsed once, here: the components draw what this says and trust it.
    if (
      health.serverVersion.length > MAX_VERSION_LENGTH ||
      health.protocolVersion.length > MAX_VERSION_LENGTH
    ) {
      return { kind: 'unreachable' };
    }

    return {
      kind: 'ready',
      serverVersion: health.serverVersion,
      protocolVersion: health.protocolVersion,
    };
  } catch (caughtError) {
    // Anything that goes wrong here is a state of the page, not a crash: it says what to do next.
    if (caughtError instanceof RefusedError && caughtError.status === REFUSED_STATUS) {
      return { kind: 'no-session' };
    }

    return { kind: 'unreachable' };
  }
}

/**
 * Starts the page: trades the launch code (if the address held one), then asks the server for its
 * version through the gateway. Every outcome of the network is a `ServerStatus`; it rejects only
 * for a bug. A version longer than `MAX_VERSION_LENGTH` is the unreachable state, not a line to
 * draw. Call it once, before the first render.
 */
export async function loadServerStatus(params: { env: ShellEnvironment }): Promise<ServerStatus> {
  const exchange = await exchangeLaunchCode(params);

  if (exchange === 'refused') return { kind: 'link-used' };

  if (exchange === 'unreachable') return { kind: 'unreachable' };

  return readServerVersions(params);
}
