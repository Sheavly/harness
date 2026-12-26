import { describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;

type Seen = { host: string; path: string; headers: Record<string, string | string[] | undefined> };

/** Calls `check` until it is true; the page's scripts run on their own schedule. */
async function eventually(check: () => boolean, timeoutMs = 8000): Promise<void> {
  const deadline = performance.now() + timeoutMs;

  while (!check()) {
    if (performance.now() > deadline) {
      throw new Error('timed out waiting');
    }

    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'credentials of a page across two origins', executable }),
  () => {
    const seen: Seen[] = [];
    const world = useRealBrowser({
      executable: executable!,
      routes: (live) => {
        const other = (target: string) => `http://other.example.com:${live.server.port}${target}`;
        const record = (path: string) => (request: { headers: Seen['headers'] }) =>
          seen.push({ host: String(request.headers.host), path, headers: request.headers });

        return {
          '/sign-in': (_request, response) => {
            response.setHeader('set-cookie', 'session=OWN-SESSION; Path=/');
            response.setHeader('content-type', 'text/html');
            response.end('<html><head><title>Signed in</title></head><body>x</body></html>');
          },
          '/leaky-page': html(`<script>
          fetch('/hop', { headers: { authorization: 'Bearer SECRET', 'x-secret': 'SECRET', 'x-api-key': 'SECRET' } })
            .catch(() => undefined)
            .then(() => { document.title = 'fetched'; });
        </script>`),
          '/hop': (request, response) => {
            record('/hop')(request);
            response.writeHead(302, { location: other('/landing') });
            response.end();
          },
          '/landing': (request, response) => {
            record('/landing')(request);
            response.setHeader('access-control-allow-origin', '*');
            response.end('landed');
          },
        };
      },
    });

    it('sends its own cookie to its own origin and nothing it holds to the origin it is redirected to', async () => {
      await world.page.goto({ url: world.server.url('/sign-in'), signal: never });
      await world.page.goto({ url: world.server.url('/leaky-page'), signal: never });
      await eventually(() => seen.some((each) => each.path === '/landing'));

      const first = seen.find((each) => each.path === '/hop');
      const second = seen.find((each) => each.path === '/landing');

      // The origin the page asked gets what the page set, and the cookie of that origin.
      expect(first?.headers.authorization).toBe('Bearer SECRET');
      expect(first?.headers['x-secret']).toBe('SECRET');
      expect(String(first?.headers.cookie)).toContain('session=OWN-SESSION');

      // The origin it was sent on to gets none of it.
      expect(second?.host).toContain('other.example.com');

      const received = JSON.stringify(second?.headers);

      for (const secret of ['SECRET', 'OWN-SESSION']) {
        expect(received).not.toContain(secret);
      }

      expect(Object.keys(second?.headers ?? {})).not.toEqual(
        expect.arrayContaining(['authorization']),
      );
      expect(second?.headers.cookie).toBeUndefined();
      expect(second?.headers['x-api-key']).toBeUndefined();
    });
  },
);
