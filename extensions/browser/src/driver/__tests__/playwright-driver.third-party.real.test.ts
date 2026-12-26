import { describe, expect, it } from 'vitest';
import type { GuardRequest, GuardVerdict } from '../browser-driver.types.js';
import { decideRequest, verdictOf } from '../../session/request-guard.helper.js';
import { decision, openTestGate } from '../../testing/approvals.fake.js';
import {
  findSystemBrowser,
  html,
  policyGuard,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';
import type { RealWorld } from '../../testing/testing.types.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Everything the page asks the other origin for, one path each, so a hit says which way it came. */
const THIRD_PATHS = [
  '/third-img',
  '/third-script.js',
  '/third-style.css',
  '/third-frame',
  '/third-fetch',
  '/third-xhr',
  '/third-beacon',
  '/third-events',
  '/third-redirected',
];

type Mode = { name: string; strict: boolean; allowThird: boolean; hears: string[] };

/**
 * By default the document of a frame at a new origin is a navigation that needs the user's yes,
 * and nobody answers here, so it is the one thing the other origin does not hear; all the rest it
 * does, without a question. In strict mode it hears of nothing, unless it is an allowed origin.
 */
const MODES: Mode[] = [
  {
    name: 'by default',
    strict: false,
    allowThird: false,
    hears: THIRD_PATHS.filter((path) => path !== '/third-frame'),
  },
  { name: 'in strict mode', strict: true, allowThird: false, hears: [] },
  {
    name: 'in strict mode with the other origin allowed',
    strict: true,
    allowThird: true,
    hears: THIRD_PATHS,
  },
];

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a page that loads from another origin', executable }),
  () => {
    describe.each(MODES)('$name', (mode) => {
      let gate: ReturnType<typeof openTestGate> | undefined;
      // The server starts after the routes are made, so its port is read when a request comes.
      const third = (target: string) => `http://third.example.com:${world.server.port}${target}`;
      const guard = async (request: GuardRequest): Promise<GuardVerdict> => {
        // The page itself was chosen by the user, as a tool call would have asked.
        if (request.kind === 'navigation') {
          return policyGuard()(request);
        }

        gate ??= openTestGate({
          answer: () => decision('skip'),
          allowed: mode.allowThird ? [third('')] : [],
        });

        return verdictOf(
          await decideRequest({ gate: gate.gate, strict: mode.strict, call: undefined, request }),
        );
      };
      const world: RealWorld = useRealBrowser({
        executable: executable!,
        guard,
        limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
        routes: () => ({
          '/page': html(
            () => `
            <img src="${third('/third-img')}">
            <script src="${third('/third-script.js')}"></script>
            <link rel="stylesheet" href="${third('/third-style.css')}">
            <iframe src="${third('/third-frame')}"></iframe>
            <script>
              fetch('${third('/third-fetch')}', { mode: 'no-cors' }).catch(() => undefined);
              const xhr = new XMLHttpRequest();
              xhr.open('GET', '${third('/third-xhr')}');
              xhr.onerror = () => undefined;
              xhr.send();
              navigator.sendBeacon('${third('/third-beacon')}', 'what the page holds');
              const events = new EventSource('${third('/third-events')}');
              events.onerror = () => events.close();
              fetch('/redirect-to-third', { mode: 'no-cors' }).catch(() => undefined);
              fetch('/own-fetch');
              new Image().src = '/own-img';
              document.title = 'ran';
            </script>`,
          ),
          '/redirect-to-third': (_request, response) => {
            response.writeHead(302, { location: third('/third-redirected') });
            response.end();
          },
        }),
      });
      const hitsOf = (paths: readonly string[]) =>
        paths.filter((path) => world.server.hits.some((hit) => hit.startsWith(path)));

      it('loads what is for the page itself, whatever the mode', async () => {
        world.server.hits.length = 0;
        await world.page.goto({ url: world.server.url('/page'), signal: never });
        await settle(1500);

        expect((await world.page.location()).title).toBe('ran');
        expect(hitsOf(['/own-fetch', '/own-img', '/redirect-to-third'])).toEqual([
          '/own-fetch',
          '/own-img',
          '/redirect-to-third',
        ]);
      });

      it(
        mode.hears.length === 0
          ? 'sends the other origin nothing at all: no image, script, style, frame, fetch, XHR, beacon, event stream or redirect to it'
          : 'lets the other origin hear from the page: an image, script, style, fetch, XHR, beacon, event stream and a redirect to it',
        async () => {
          world.server.hits.length = 0;
          await world.page.goto({ url: world.server.url('/page'), signal: never });
          await settle(1500);

          expect(hitsOf(THIRD_PATHS)).toEqual(mode.hears);
        },
      );
    });
  },
);
