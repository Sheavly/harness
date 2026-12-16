import { GatewayStartError } from '../errors/gateway.errors.js';
import { PAGE_SOURCE_MESSAGE } from './gateway.constants.js';
import type { PageSource } from './gateway.types.js';

/** The own property `name` of `options`, or undefined: an inherited one is never read. */
function ownValue(params: { options: object; name: 'clientDir' | 'devServer' }): unknown {
  const { options, name } = params;

  return Object.hasOwn(options, name) ? (options as Record<string, unknown>)[name] : undefined;
}

/**
 * Which page the gateway serves, read from the options once, as the gateway's own error when it is
 * not exactly one string. Only own properties count: `Object.prototype.devServer`, set by anything
 * else in the process, must not put a gateway that was given nothing into dev mode. A value that is
 * not a string (`null`, a number, an object) is refused the same way, and no value is echoed.
 * @throws GatewayStartError for none, both, or a source that is not a string.
 */
export function readPageSource(options: object): PageSource {
  const clientDir = ownValue({ options, name: 'clientDir' });
  const devServer = ownValue({ options, name: 'devServer' });
  const given = [clientDir, devServer].filter((value) => value !== undefined);

  if (given.length !== 1 || typeof given[0] !== 'string') {
    throw new GatewayStartError(PAGE_SOURCE_MESSAGE);
  }

  // Both fields are written, as own properties: a missing one would be read from the prototype.
  return typeof clientDir === 'string'
    ? { clientDir, devServer: undefined }
    : { clientDir: undefined, devServer: devServer as string };
}
