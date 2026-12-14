import { EXCHANGE_CONTENT_TYPE, REFUSED_STATUS, SESSION_PATH } from './shell.constants.js';
import type { ExchangeResult, ShellEnvironment } from './shell.types.js';

/**
 * Trades the launch code for a session cookie. The code is taken from the holder that the entry's
 * first import filled while it removed the fragment from the address, so it is out of the URL and
 * the history however the page's other modules fare; taking it empties the holder, so the code is
 * sent once and kept nowhere. No code (a reload, a bookmark) is `none`, and nothing is sent.
 *
 * The request goes to the page's own origin, which is the only place the cookie it earns is sent;
 * the browser adds `Origin` and `Sec-Fetch-Site` itself, and the gateway insists on both.
 */
export async function exchangeLaunchCode(params: {
  env: ShellEnvironment;
}): Promise<ExchangeResult> {
  const { location, takeLaunchCode, fetch } = params.env;
  const code = takeLaunchCode();

  if (code === undefined) return 'none';

  try {
    const response = await fetch(new URL(SESSION_PATH, location.origin), {
      method: 'POST',
      headers: { 'content-type': EXCHANGE_CONTENT_TYPE },
      body: JSON.stringify({ code }),
      credentials: 'same-origin',
      redirect: 'error',
    });

    if (response.ok) return 'accepted';

    return response.status === REFUSED_STATUS ? 'refused' : 'unreachable';
  } catch (caughtError) {
    // A request that never got an answer is the one expected failure: `fetch` reports it as a
    // `TypeError`, the gateway is gone. Anything else is a bug and is not hidden.
    if (caughtError instanceof TypeError) return 'unreachable';

    throw caughtError;
  }
}
