import { describe, expect, it } from 'vitest';
import type { GuardRequest } from '../browser-driver.types.js';
import {
  policyGuard,
  findSystemBrowser,
  html,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const noAbort = new AbortController().signal;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'which address counts as the one the agent named', executable }),
  () => {
    const asked: GuardRequest[] = [];
    const allow = policyGuard();
    let origin = '';
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      guard: (request) => {
        asked.push(request);

        return allow(request);
      },
      routes: () => ({
        '/hop': (_request, response) => {
          response.writeHead(302, { location: `${origin}/final` });
          response.end();
        },
        '/final': html('<p>final</p>', 'Final'),
        '/leaves': html(
          () =>
            `<script>setTimeout(() => { location.href = '${origin}/elsewhere'; }, 50);</script>`,
          'Leaves',
        ),
        '/elsewhere': html('<p>elsewhere</p>', 'Elsewhere'),
      }),
    });

    const namedPaths = () =>
      asked
        .filter((request) => request.named === true)
        .map((request) => new URL(request.url).pathname);

    it('is the address of the visit, never where a redirect of it leads', async () => {
      asked.length = 0;
      origin = world.server.url('');
      await world.page.goto({ url: world.server.url('/hop'), signal: noAbort });

      expect(asked.some((request) => new URL(request.url).pathname === '/final')).toBe(true);
      expect(namedPaths()).toEqual(['/hop']);
    });

    it('is never an address a page navigated to on its own', async () => {
      asked.length = 0;
      origin = world.server.url('');
      await world.page.goto({ url: world.server.url('/leaves'), signal: noAbort });
      await pause(600);

      expect(asked.some((request) => new URL(request.url).pathname === '/elsewhere')).toBe(true);
      expect(namedPaths()).toEqual(['/leaves']);
    });
  },
);
