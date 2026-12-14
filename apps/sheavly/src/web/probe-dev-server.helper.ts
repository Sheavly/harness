import { WebError } from '../errors/cli.errors.js';
import { DEV_SERVER_UNREACHABLE_MESSAGE, PROBE_TIMEOUT_MS } from './web.constants.js';

/**
 * Asks the dev server at `hostHeader` (an address the web UI already checked to be on this machine)
 * for its page, and gives up after `timeoutMs` or when `signal` aborts (the request is dropped): any answer, an error status included, shows that
 * something listens. The answer is not read or kept, and a redirect is not followed.
 * @throws WebError, naming nothing of the address or the answer, when nothing answers in time.
 */
export async function probeDevServer(params: {
  hostHeader: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<void> {
  const { hostHeader, timeoutMs = PROBE_TIMEOUT_MS, signal } = params;

  try {
    const response = await fetch(`http://${hostHeader}/`, {
      redirect: 'manual',
      signal: AbortSignal.any([AbortSignal.timeout(timeoutMs), ...(signal ? [signal] : [])]),
    });

    await response.body?.cancel();
  } catch (caughtError) {
    throw new WebError(DEV_SERVER_UNREACHABLE_MESSAGE, { cause: caughtError });
  }
}
