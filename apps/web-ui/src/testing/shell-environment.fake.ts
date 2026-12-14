import type { ShellEnvironment } from '../shell/shell.types.js';
import type { ShellCall } from './testing.types.js';

/**
 * A browser for the page's code: the launch code the address held (answered once, as the real
 * holder does, and `taken` counts how often it was asked) and a `fetch` that answers from
 * `answer`. `calls` keeps every request the page made, in order. A `fetch` with no `answer`
 * refuses to connect. Tests only.
 */
export function fakeShell(params: {
  /** The launch code the address held; none by default (a reload). */
  code?: string;
  /** The page's origin; a made-up one by default. */
  origin?: string;
  answer?: (call: { url: URL; method: string; headers: Headers; body?: string }) => Response;
}) {
  const origin = params.origin ?? 'http://127.0.0.1:4310';
  const calls: ShellCall[] = [];
  let held = params.code;
  let taken = 0;
  const env: ShellEnvironment = {
    location: { origin },
    takeLaunchCode: () => {
      const code = held;

      held = undefined;
      taken += 1;

      return code;
    },
    fetch: (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const body = typeof init?.body === 'string' ? init.body : undefined;
      const call: ShellCall = {
        url,
        method: init?.method ?? 'GET',
        headers: new Headers(init?.headers),
        body,
        credentials: init?.credentials,
        redirect: init?.redirect,
      };

      calls.push(call);

      if (params.answer === undefined) return Promise.reject(new TypeError('fetch failed'));

      return Promise.resolve(
        params.answer({
          url,
          method: call.method,
          headers: call.headers,
          ...(body !== undefined && { body }),
        }),
      );
    },
  };

  return { env, calls, origin, timesTaken: () => taken };
}
