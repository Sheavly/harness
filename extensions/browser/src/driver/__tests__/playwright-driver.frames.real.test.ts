import { describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const noAbort = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** What the code that runs inside the frame does: asks the local server and opens a socket to it. */
const probe = (kind: string, base: () => string) =>
  `fetch('${base()}/hit-${kind}').catch(() => 0); try { new WebSocket('${base().replace('http', 'ws')}/sock-${kind}'); } catch (error) { /* refused */ }`;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'what the frames of a local page reach', executable }),
  () => {
    let base = '';
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 8000, requestTimeoutMs: 3000 },
      routes: () => ({
        '/srcdoc': html(
          () =>
            `<iframe srcdoc="<script>${probe('srcdoc', () => base).replaceAll('"', '&quot;')}</script>"></iframe>`,
        ),
        '/blank': html(
          () =>
            `<script>const f = document.createElement('iframe'); document.body.append(f); f.contentWindow.eval(${JSON.stringify(probe('blank', () => base))});</script>`,
        ),
        '/blob': html(
          () =>
            `<script>const url = URL.createObjectURL(new Blob(['<script>' + ${JSON.stringify(probe('blob', () => base))} + '<\\/script>'], { type: 'text/html' })); const f = document.createElement('iframe'); f.src = url; document.body.append(f);</script>`,
        ),
        '/data': html(
          () =>
            `<script>const f = document.createElement('iframe'); f.src = 'data:text/html,' + encodeURIComponent('<script>' + ${JSON.stringify(probe('data', () => base))} + '<\\/script>'); document.body.append(f);</script>`,
        ),
        '/shared-worker.js': (_request, response) => {
          response.setHeader('content-type', 'text/javascript');
          response.end(`onconnect = () => { ${probe('shared', () => base)} };`);
        },
        '/shared': html(
          () => `<script>new SharedWorker('/shared-worker.js').port.start();</script>`,
        ),
      }),
    });

    const reached = async (kind: string) => {
      base = world.server.localUrl('');
      await world.page.goto({ url: world.server.localUrl(`/${kind}`), signal: noAbort });
      await wait(700);

      return {
        fetched: world.server.hits.includes(`/hit-${kind}`),
        socket: world.server.upgrades.includes(`/sock-${kind}`),
      };
    };

    it.each([
      ['srcdoc', { fetched: true, socket: true }],
      ['blank', { fetched: true, socket: true }],
    ])(
      'reaches the local server from a %s frame of a local page, as the page itself does',
      async (kind, expected) => {
        expect(await reached(kind)).toEqual(expected);
      },
    );

    it.each(['blob', 'data'])(
      'reaches nothing from a %s frame, whose origin nobody can attribute',
      async (kind) => {
        expect(await reached(kind)).toEqual({ fetched: false, socket: false });
      },
    );

    it('reaches nothing from a shared worker, which is of no page the driver holds', async () => {
      expect(await reached('shared')).toEqual({ fetched: false, socket: false });
    });
  },
);
