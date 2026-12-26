import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startDecoySockets } from '../../testing/decoy-sockets.fake.js';
import { launchRawChrome } from '../../testing/raw-chrome.fake.js';
import {
  findSystemBrowser,
  html,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';
import type { DecoySockets } from '../../testing/testing.types.js';
import { CHROME_ARGS } from '../driver.constants.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A page script that points every kind of ICE server at the decoy, then waits for gathering. */
const iceScript = (port: number) => `(async () => {
  const urls = [
    'stun:127.0.0.1:${port}',
    'turn:127.0.0.1:${port}?transport=udp',
    'turn:127.0.0.1:${port}?transport=tcp',
    'turns:127.0.0.1:${port}?transport=tcp',
  ];
  const pc = new RTCPeerConnection({ iceServers: [{ urls, username: 'u', credential: 'c' }] });
  pc.createDataChannel('x');
  await pc.setLocalDescription(await pc.createOffer());
  await new Promise((resolve) => setTimeout(resolve, 2500));
  pc.close();
  return 'tried';
})()`;

describe.skipIf(!executable)(
  realBrowserTitle({ title: "what the browser's own options stop", executable }),
  () => {
    let decoy: DecoySockets;

    beforeAll(async () => {
      decoy = await startDecoySockets();
    });

    afterAll(async () => {
      await decoy.close();
    });

    it('is heard by a decoy when WebRTC is not restricted: the test can see what it looks for', async () => {
      const chrome = await launchRawChrome({
        executable: executable!,
        without: 'webrtc',
        prepareProfile: false,
      });

      try {
        expect(await chrome.evaluate(iceScript(decoy.port))).toBe('tried');
      } finally {
        await chrome.close();
      }

      expect(decoy.udpPackets()).toBeGreaterThan(0);
    });

    it('sends nothing to a STUN or TURN server of the page own choosing, over UDP, TCP or TLS', async () => {
      const [udpBefore, tcpBefore] = [decoy.udpPackets(), decoy.tcpConnections()];
      const chrome = await launchRawChrome({ executable: executable! });

      try {
        expect(await chrome.evaluate(iceScript(decoy.port))).toBe('tried');
      } finally {
        await chrome.close();
      }

      expect(decoy.udpPackets() - udpBefore).toBe(0);
      expect(decoy.tcpConnections() - tcpBefore).toBe(0);
    });

    it('reaches nothing without a ticket: what a page asks for on its own is refused by the proxy', async () => {
      const tcpBefore = decoy.tcpConnections();
      const chrome = await launchRawChrome({ executable: executable! });

      try {
        await chrome.evaluate(`(async () => {
          const target = 'http://127.0.0.1:${decoy.port}';
          await fetch(target + '/plain', { mode: 'no-cors' }).catch(() => 0);
          await fetch(target + '/forged', { headers: { 'x-sheavly-ticket': 'f'.repeat(32) }, mode: 'no-cors' }).catch(() => 0);
          for (const rel of ['preconnect', 'prefetch']) {
            const link = document.createElement('link'); link.rel = rel; link.href = target + '/hint'; document.head.append(link);
          }
          new WebSocket('ws://127.0.0.1:${decoy.port}/socket');
          new Worker(URL.createObjectURL(new Blob(["new WebSocket('ws://127.0.0.1:${decoy.port}/in-worker')"])));
          await new Promise((resolve) => setTimeout(resolve, 1500));
          return 'tried';
        })()`);
        // It did reach the proxy: the proxy is what said no, and nothing went on to the decoy.
        expect(chrome.refusedByProxy()).toBeGreaterThan(0);
      } finally {
        await chrome.close();
      }

      expect(decoy.tcpConnections() - tcpBefore).toBe(0);
    });

    it('is started with the WebRTC policy argument itself, which no other layer would show missing', () => {
      expect(CHROME_ARGS).toContain('--webrtc-ip-handling-policy=disable_non_proxied_udp');
      // The flag that does nothing in Chrome 153 is not mistaken for it.
      expect(CHROME_ARGS.some((arg) => arg.startsWith('--force-webrtc'))).toBe(false);
    });
  },
);

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'what the driver does to every page', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      // Everything is allowed here: what is asked is what the browser does by its own options.
      guard: async ({ url }) => ({ allowed: true, url, scope: 'public' }),
      routes: () => ({
        '/sw-page': html(`<script>
        navigator.serviceWorker.register('/sw.js').then(
          () => { document.title = 'sw:registered'; },
          (error) => { document.title = 'sw:rejected ' + error.name; });
      </script>`),
        '/sw.js': (_request, response) => {
          response.setHeader('content-type', 'text/javascript');
          response.end("self.addEventListener('install', () => { fetch('/from-the-worker'); });");
        },
        '/rtc-frames': html(`<script>
        const frame = document.createElement('iframe');
        document.body.appendChild(frame);
        const srcdoc = document.createElement('iframe');
        srcdoc.srcdoc = '<p>x</p>';
        srcdoc.onload = () => {
          document.title = 'main:' + typeof RTCPeerConnection
            + ' webkit:' + typeof webkitRTCPeerConnection
            + ' frame:' + typeof frame.contentWindow.RTCPeerConnection
            + ' srcdoc:' + typeof srcdoc.contentWindow.RTCPeerConnection;
        };
        document.body.appendChild(srcdoc);
      </script>`),
        '/hog': html(`<script>
        const keep = [];
        for (let i = 0; i < 94; i += 1) { keep.push(new Array(2_000_000).fill(i)); }
        document.title = 'survived ' + keep.length * 16 + 'MB';
      </script>`),
      }),
    });

    it('has no RTCPeerConnection in the page, a frame it makes or a srcdoc frame', async () => {
      await world.page.goto({ url: world.server.url('/rtc-frames'), signal: never });
      await settle(500);

      expect((await world.page.location()).title).toBe(
        'main:undefined webkit:undefined frame:undefined srcdoc:undefined',
      );
    });

    it('lets a page ask for a service worker and gets none: the call is never rejected and no script is fetched', async () => {
      world.server.hits.length = 0;
      // Chrome counts the address of the server as a secure context, so register() is really asked.
      await world.page.goto({ url: world.server.localUrl('/sw-page'), signal: never });
      await settle(2000);

      // With service workers allowed, the same call is rejected within a second (its script is
      // refused by the closed proxy). Blocked, the call is left pending or answered at once, never
      // rejected, and no script is asked for: that is what tells the two modes apart.
      expect((await world.page.location()).title).not.toContain('rejected');
      expect(world.server.hits).not.toContain('/sw.js');
      expect(world.server.hits).not.toContain('/from-the-worker');
    });

    it('closes a page that allocates a gigabyte and a half, and the next page works', async () => {
      const started = performance.now();

      // The page dies before its script ends, so it never gets to say it survived.
      const hog = await world.page
        .goto({ url: world.server.url('/hog'), signal: never })
        .catch((caughtError: unknown) => caughtError);

      expect(performance.now() - started).toBeLessThan(15_000);
      expect(JSON.stringify(hog)).not.toContain('survived');

      const next = await world.page
        .goto({ url: world.server.url('/hello'), signal: never })
        .catch((caughtError: unknown) => caughtError);

      expect(next).toMatchObject({ title: 'Page' });
    });
  },
);
