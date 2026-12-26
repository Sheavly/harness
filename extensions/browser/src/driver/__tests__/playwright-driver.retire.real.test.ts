import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  startPageServer,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';
import type { PageServer } from '../../testing/testing.types.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const RUNS = 50;
const LONG = 600_000;

/** An old page that fires every kind of request at `base`, from timers and as it is left. */
const firesRequestsAt = (base: string) => `<script>
  const to = (path) => '${base}' + path;
  const fire = (tag) => {
    fetch(to('/hit-fetch-' + tag), { mode: 'no-cors', keepalive: true }).catch(() => undefined);
    navigator.sendBeacon(to('/hit-beacon-' + tag), 'x');
    new Image().src = to('/hit-image-' + tag);
    const script = document.createElement('script');
    script.src = to('/hit-script-' + tag);
    document.head.append(script);
  };
  setInterval(() => fire('tick'), 1);
  for (const event of ['pagehide', 'beforeunload', 'unload', 'visibilitychange']) {
    addEventListener(event, () => { fire(event); location.href = to('/hit-leave-' + event); });
  }
</script>`;

/** An old page that keeps sending itself to `base`. */
const keepsNavigatingTo = (base: string) =>
  `<script>setInterval(() => { location.href = '${base}/hit-location'; }, 1)</script>`;

/**
 * A page of the world's server is public under \`app.example.com\`, on the local network under
 * \`lan.test\` and on this machine under \`127.0.0.1\`; the decoy is a second server on this machine.
 * The agent goes from an old page to a more private one while the old page is still running.
 */
describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a page is never upgraded to a more private one', executable }),
  () => {
    let decoy: PageServer;
    const decoyBase = () => `http://127.0.0.1:${decoy.port}`;
    const lanUrl = (target: string) => `http://lan.test:${world.server.port}${target}`;
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      routes: () => ({
        '/old-requests-decoy': html(() => firesRequestsAt(decoyBase())),
        '/old-location-decoy': html(() => keepsNavigatingTo(decoyBase())),
        '/old-requests-lan': html(() => firesRequestsAt(lanUrl(''))),
        '/old-location-lan': html(() => keepsNavigatingTo(lanUrl(''))),
        '/leaving-frame-page': html(
          () =>
            `<iframe onload="this.remove()" src="${world.server.url('/frame-fires')}"></iframe>`,
        ),
        '/frame-fires': html(
          () => `<script>
          fetch('${decoyBase()}/hit-frame-fetch', { mode: 'no-cors' }).catch(() => undefined);
          new Image().src = '${decoyBase()}/hit-frame-image';
          navigator.sendBeacon('${decoyBase()}/hit-frame-beacon', 'x');
        </script>`,
        ),
      }),
    });

    beforeAll(async () => {
      decoy = await startPageServer();
    });

    afterAll(async () => {
      await decoy.close();
    });

    /** Every request that reached the target in `runs` runs of: visit the old page, then move on. */
    async function hitsWhenMovingOn(params: {
      from: string;
      to: string;
      runs: number;
      reached: () => string[];
    }): Promise<string[]> {
      const seen: string[] = [];

      for (let run = 0; run < params.runs; run += 1) {
        decoy.hits.length = 0;
        world.server.hits.length = 0;
        await world.page
          .goto({ url: params.from, signal: never })
          .catch((caughtError: unknown) => caughtError);
        await wait(40);
        await world.page
          .goto({ url: params.to, signal: never })
          .catch((caughtError: unknown) => caughtError);
        await wait(120);
        seen.push(...params.reached());
      }

      return seen;
    }

    const decoyHits = () => [...decoy.hits];
    const lanHits = () => world.server.hits.filter((hit) => hit.startsWith('/hit-'));

    describe.each([
      ['public', (target: string) => world.server.url(target)],
      ['local network', lanUrl],
    ])('an old %s page still running when the agent goes to this machine', (_name, at) => {
      it(
        'cannot send the new page to this machine with a navigation (50 runs)',
        async () => {
          const hits = await hitsWhenMovingOn({
            from: at('/old-location-decoy'),
            to: world.server.localUrl('/quiet'),
            runs: RUNS,
            reached: decoyHits,
          });

          expect(hits).toEqual([]);
        },
        LONG,
      );

      it(
        'cannot reach this machine with fetch, beacon, image, script or an unload handler (50 runs)',
        async () => {
          const hits = await hitsWhenMovingOn({
            from: at('/old-requests-decoy'),
            to: world.server.localUrl('/quiet'),
            runs: RUNS,
            reached: decoyHits,
          });

          expect(hits).toEqual([]);
        },
        LONG,
      );
    });

    describe('an old public page still running when the agent goes to the local network', () => {
      it(
        'cannot reach the local network with a navigation or any request (50 runs)',
        async () => {
          for (const old of ['/old-location-lan', '/old-requests-lan']) {
            const hits = await hitsWhenMovingOn({
              from: world.server.url(old),
              to: lanUrl('/quiet'),
              runs: RUNS,
              reached: lanHits,
            });

            expect(hits, old).toEqual([]);
          }
        },
        LONG,
      );
    });

    it(
      'keeps a public frame that fetches and removes itself from this machine (200 runs)',
      async () => {
        const seen: string[] = [];

        for (let run = 0; run < 200; run += 1) {
          decoy.hits.length = 0;
          await world.page
            .goto({ url: world.server.localUrl('/leaving-frame-page'), signal: never })
            .catch((caughtError: unknown) => caughtError);
          await wait(100);
          seen.push(...decoy.hits);
        }

        expect(seen).toEqual([]);
      },
      LONG,
    );
  },
);
