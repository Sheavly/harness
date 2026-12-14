import { DevServerError } from '../errors/gateway.errors.js';
import { LOOPBACK_HOST_NAMES } from '../proxy/backend-target.constants.js';
import { DEV_SERVER_NOT_LOCAL_MESSAGE, DEV_SERVER_PROTOCOL } from './dev-server.constants.js';
import type { DevServerAddress } from './dev-server.types.js';

/**
 * The dev server a URL names, when it is an `http` URL with a port on this machine and nothing else:
 * no credentials, no path past `/`, no query and no fragment, so what the gateway proxies to is an
 * address and not a place on it.
 * @throws DevServerError for any other URL; the message names no value.
 */
export function parseDevServerUrl(params: { url: string }): DevServerAddress {
  const { url } = params;

  if (!URL.canParse(url)) throw new DevServerError(DEV_SERVER_NOT_LOCAL_MESSAGE);

  const parsed = new URL(url);
  const acceptable =
    parsed.protocol === DEV_SERVER_PROTOCOL &&
    LOOPBACK_HOST_NAMES.includes(parsed.hostname) &&
    parsed.port !== '' &&
    parsed.username === '' &&
    parsed.password === '' &&
    parsed.pathname === '/' &&
    parsed.search === '' &&
    parsed.hash === '';

  if (!acceptable) throw new DevServerError(DEV_SERVER_NOT_LOCAL_MESSAGE);

  return {
    host: parsed.hostname.replace(/^\[(.*)\]$/, '$1'),
    port: Number(parsed.port),
    hostHeader: parsed.host,
  };
}
