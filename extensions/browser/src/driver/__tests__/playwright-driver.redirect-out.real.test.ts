import type { IncomingMessage, ServerResponse } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GuardRequest, GuardVerdict } from '../browser-driver.types.js';
import { decideRequest, verdictOf } from '../../session/request-guard.helper.js';
import { decision, openTestGate } from '../../testing/approvals.fake.js';
import {
  findSystemBrowser,
  html,
  policyGuard,
  realBrowserTitle,
  startPageServer,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import type { PageServer, RealWorld } from '../../testing/testing.types.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A picture of one pixel. */
const ONE_PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

const KINDS = ['img', 'script', 'style', 'font'] as const;

type Kind = (typeof KINDS)[number];

type Seen = { kind: Kind; headers: IncomingMessage['headers'] };

const ANSWERS: Record<Kind, { type: string; body: string | Buffer }> = {
  img: { type: 'image/png', body: ONE_PIXEL },
  script: { type: 'text/javascript', body: 'window.r.script = 1;' },
  style: { type: 'text/css', body: 'body { color: red }' },
  font: { type: 'font/woff2', body: 'not a font, the request is what is looked at' },
};

/** What the page records of itself once it has loaded, as the title. */
const PAGE = `
  <script>window.r = {};</script>
  <img src="/redir/img" onload="r.img = 1" onerror="r.img = 0">
  <script src="/redir/script"></script>
  <link rel="stylesheet" href="/redir/style" onload="r.style = 1" onerror="r.style = 0">
  <style>@font-face { font-family: F; src: url(/redir/font); } p { font-family: F; }</style>
  <p>text</p>
  <img src="/redir/back"><img src="/redir/same">
  <script>
    addEventListener('load', () => {
      document.fonts.load('16px F', 'a')
        .then((fonts) => { r.font = fonts.length; }, () => { r.font = 0; })
        .then(() => { document.title = JSON.stringify(r); });
    });
  </script>`;

type Mode = { name: string; strict: boolean; loads: boolean };

const MODES: Mode[] = [
  { name: 'by default', strict: false, loads: true },
  { name: 'in strict mode', strict: true, loads: false },
];

describe.skipIf(!executable)(
  realBrowserTitle({
    title: 'an image, script, stylesheet and font redirected to another origin',
    executable,
  }),
  () => {
    describe.each(MODES)('$name', (mode) => {
      const seen: Seen[] = [];
      const other = (target: string) => `http://other.example.com:${world.server.port}${target}`;
      const appUrl = (target: string) => world.server.url(target);
      // Nobody answers a question here, so what asks is refused; the visits the test makes itself
      // are navigations, which the policy alone decides.
      const asking = openTestGate({ answer: () => decision('skip'), allowed: [] });
      const guard = async (request: GuardRequest): Promise<GuardVerdict> => {
        const { strict } = mode;

        return request.kind === 'navigation'
          ? policyGuard()(request)
          : verdictOf(await decideRequest({ gate: asking.gate, strict, call: undefined, request }));
      };
      const asset = (kind: Kind) => (request: IncomingMessage, response: ServerResponse) => {
        seen.push({ kind, headers: request.headers });
        response.writeHead(200, {
          'content-type': ANSWERS[kind].type,
          'access-control-allow-origin': request.headers.origin ?? '',
          'access-control-allow-credentials': 'true',
          'set-cookie': 'leak=1; Path=/',
        });
        response.end(ANSWERS[kind].body);
      };
      const world: RealWorld = useRealBrowser({
        executable: executable!,
        guard,
        limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
        routes: () => ({
          '/page': html(PAGE),
          '/set': (request, response) => {
            const cookie = new URL(request.url ?? '', 'http://x').searchParams.get('c') ?? '';

            response.writeHead(200, {
              'content-type': 'text/html',
              'set-cookie': `${cookie}; Path=/`,
            });
            response.end('<p>set</p>');
          },
          '/cookies': (request, response) => {
            response.writeHead(200, { 'content-type': 'text/html' });
            response.end(`<p>cookies=${request.headers.cookie ?? ''}</p>`);
          },
          // A chain that leaves and comes back, and one that stays: each ends on a picture that sets a cookie.
          '/redir/back': (_request, response) => {
            response.writeHead(302, { location: other('/hop/back') });
            response.end();
          },
          '/hop/back': (_request, response) => {
            response.writeHead(302, { location: appUrl('/asset/back') });
            response.end();
          },
          '/redir/same': (_request, response) => {
            response.writeHead(302, { location: appUrl('/asset/same') });
            response.end();
          },
          '/asset/back': settingCookie('returned=1'),
          '/asset/same': settingCookie('kept=1'),
          ...Object.fromEntries(
            KINDS.flatMap((kind) => [
              [`/redir/${kind}`, redirectTo(kind)],
              [`/asset/${kind}`, asset(kind)],
            ]),
          ),
        }),
      });

      function settingCookie(cookie: string) {
        return (_request: IncomingMessage, response: ServerResponse) => {
          response.writeHead(200, {
            'content-type': 'image/png',
            'set-cookie': `${cookie}; Path=/`,
          });
          response.end(ONE_PIXEL);
        };
      }

      function redirectTo(kind: Kind) {
        return (_request: IncomingMessage, response: ServerResponse) => {
          response.writeHead(302, { location: other(`/asset/${kind}`) });
          response.end();
        };
      }

      /** Visits an address and says what the cookies of that origin are. */
      async function cookiesAt(url: string): Promise<string> {
        await world.page.goto({ url, signal: never });

        return world.page.text({ maxBytes: 2000, signal: never });
      }

      async function loadPage(): Promise<Record<string, number>> {
        seen.length = 0;
        await world.page.goto({ url: appUrl('/page'), signal: never });

        for (let attempt = 0; attempt < 60; attempt += 1) {
          const { title } = await world.page.location();

          if (title.startsWith('{')) {
            return JSON.parse(title) as Record<string, number>;
          }

          await settle(100);
        }

        return {};
      }

      beforeAll(async () => {
        await world.page.goto({ url: other('/set?c=jar%3D1'), signal: never });
        await world.page.goto({ url: appUrl('/set?c=sess%3DSECRET'), signal: never });
      });

      it(
        mode.loads
          ? 'loads the image, script and stylesheet, and asks the server of the font'
          : 'refuses every hop to the third party in strict mode, and that server hears nothing',
        async () => {
          const loaded = await loadPage();

          if (!mode.loads) {
            expect(seen).toEqual([]);
            expect(loaded).toMatchObject({ img: 0, style: 0 });

            return;
          }

          expect(loaded).toMatchObject({ img: 1, script: 1, style: 1 });
          expect(seen.map((each) => each.kind).sort()).toEqual([...KINDS].sort());
        },
        30_000,
      );

      it.skipIf(!mode.loads)(
        'sends the second origin no cookie, no Authorization and no header of the page',
        async () => {
          await loadPage();

          expect(seen.length).toBe(KINDS.length);

          for (const each of seen) {
            const names = Object.keys(each.headers);

            expect(names, each.kind).not.toContain('cookie');
            expect(names, each.kind).not.toContain('authorization');
            expect(JSON.stringify(each.headers), each.kind).not.toContain('SECRET');
          }
        },
        30_000,
      );

      it.skipIf(!mode.loads)(
        'stores no cookie that the second origin set, for either origin',
        async () => {
          await loadPage();

          const mine = await cookiesAt(appUrl('/cookies'));

          // What a chain that stayed on the origin set is kept; what one that left, even to come
          // back, set is not, for either origin.
          expect(mine).toContain('sess=SECRET');
          expect(mine).toContain('kept=1');
          expect(mine).not.toMatch(/leak|returned/u);
          expect(await cookiesAt(other('/cookies'))).not.toMatch(/leak|returned/u);
        },
        30_000,
      );
    });

    describe('a public page redirected to this machine or the local network', () => {
      let decoy: PageServer;
      const world = useRealBrowser({
        executable: executable!,
        limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
        routes: () => ({
          '/page': html(
            () => `
            <img src="/to-loopback"><img src="/to-lan">
            <script src="/script-to-loopback"></script>
            <link rel="stylesheet" href="/style-to-lan">`,
          ),
          '/to-loopback': (_request, response) => {
            response.writeHead(302, { location: `http://127.0.0.1:${decoy.port}/t-img` });
            response.end();
          },
          '/to-lan': (_request, response) => {
            response.writeHead(302, { location: `http://lan.test:${decoy.port}/t-lan` });
            response.end();
          },
          '/script-to-loopback': (_request, response) => {
            response.writeHead(302, { location: `http://127.0.0.1:${decoy.port}/t-script` });
            response.end();
          },
          '/style-to-lan': (_request, response) => {
            response.writeHead(302, { location: `http://lan.test:${decoy.port}/t-style` });
            response.end();
          },
        }),
      });

      beforeAll(async () => {
        decoy = await startPageServer();
      });

      afterAll(async () => {
        await decoy.close();
      });

      it('gets nothing from the decoy: the hop is refused before anything is sent', async () => {
        decoy.hits.length = 0;
        world.server.hits.length = 0;
        await world.page.goto({ url: world.server.url('/page'), signal: never });
        await settle(1500);

        expect(world.server.hits.filter((hit) => hit.startsWith('/to-'))).not.toEqual([]);
        expect(decoy.hits).toEqual([]);
      }, 30_000);
    });
  },
);
