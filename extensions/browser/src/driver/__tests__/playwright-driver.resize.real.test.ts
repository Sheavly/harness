import { describe, expect, it } from 'vitest';
import { plainDevice } from '../../testing/page-calls.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { PageActionError } from '../driver.errors.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const CAP = 1_000_000;

/** The width and the height a JPEG says it has, read from its start-of-frame marker. */
function jpegSize(bytes: Uint8Array): { width: number; height: number } {
  for (let at = 2; at + 9 < bytes.length;) {
    if (bytes[at] !== 0xff) {
      at += 1;
      continue;
    }

    const marker = bytes[at + 1]!;

    if (marker === 0xc0 || marker === 0xc2) {
      return {
        height: (bytes[at + 5]! << 8) | bytes[at + 6]!,
        width: (bytes[at + 7]! << 8) | bytes[at + 8]!,
      };
    }

    at += 2 + ((bytes[at + 2]! << 8) | bytes[at + 3]!);
  }

  throw new Error('no frame marker');
}

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'the size of the page area', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 15_000, requestTimeoutMs: 8000 },
      routes: () => ({
        '/size': html(
          () => `<body id="b"><script>
            const show = () => { b.textContent = innerWidth + 'x' + innerHeight; };
            show();
            addEventListener('resize', show);
          </script></body>`,
        ),
        '/busy': html(
          () => `<body style="margin:0"><div style="height:100vh;
            background: repeating-linear-gradient(45deg, #c33 0 12px, #36c 12px 31px, #3c6 31px 47px)"></div>
            <h1 style="position:fixed;top:40px;left:40px;font-size:120px">A busy page</h1></body>`,
        ),
        '/noise': html(
          () => `<body style="margin:0"><canvas id="c"></canvas><script>
            const canvas = document.getElementById('c');
            canvas.width = innerWidth; canvas.height = innerHeight;
            const context = canvas.getContext('2d');
            const image = context.createImageData(canvas.width, canvas.height);
            for (let i = 0; i < image.data.length; i += 1) { image.data[i] = (i % 4 === 3) ? 255 : Math.floor(Math.random() * 256); }
            context.putImageData(image, 0, 0);
          </script></body>`,
        ),
      }),
    });

    const text = async () => (await world.page.text({ maxBytes: 100, signal: never })).trim();

    it('sets the size the page is laid out in, and the page is told it changed', async () => {
      await world.page.goto({ url: world.server.url('/size'), signal: never });
      expect(await text()).toBe('1280x800');

      await world.page.resize({ device: plainDevice(640, 480), signal: never });
      await wait(100);

      expect(await text()).toBe('640x480');
    });

    it('keeps the size across a page that takes the place of this one', async () => {
      await world.page.goto({ url: world.server.url('/size'), signal: never });
      await world.page.resize({ device: plainDevice(700, 500), signal: never });

      // A visit to a more private address replaces the page with a brand-new one.
      await world.page.goto({ url: world.server.localUrl('/size'), signal: never });
      await wait(100);

      expect(await text()).toBe('700x500');
    });

    /** A picture of `path` at the largest size, within `maxBytes`, or what went wrong. */
    async function pictureAtLargestSize(params: { path: string; maxBytes: number }) {
      await world.page.goto({ url: world.server.url(params.path), signal: never });
      await world.page.resize({ device: plainDevice(3840, 2160), signal: never });
      // Visited again, so that the page lays itself out at the new size.
      await world.page.goto({ url: world.server.url(params.path), signal: never });
      await wait(300);

      return world.page
        .screenshot({ maxBytes: params.maxBytes, signal: never })
        .catch((caughtError: unknown) => caughtError);
    }

    it.each([
      ['a busy page', '/busy'],
      ['noise, whose quality is lowered until it fits', '/noise'],
    ])('takes a picture of %s at the largest size within the byte limit', async (_name, path) => {
      const picture = await pictureAtLargestSize({ path, maxBytes: CAP });

      expect(picture).toBeInstanceOf(Uint8Array);
      expect((picture as Uint8Array).byteLength).toBeLessThanOrEqual(CAP);
      expect(jpegSize(picture as Uint8Array)).toEqual({ width: 3840, height: 2160 });
    });

    it('says the picture is too large, and never returns more, when not even the lowest quality fits', async () => {
      const outcome = await pictureAtLargestSize({ path: '/noise', maxBytes: 20_000 });

      expect(outcome).toBeInstanceOf(PageActionError);
      expect((outcome as PageActionError).code).toBe('too-large');
    });
  },
);
