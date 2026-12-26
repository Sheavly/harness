import { describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { never, pause } from '../../testing/pause.fake.js';

const executable = await findSystemBrowser();
const hostMegabytes = () => Math.round(process.memoryUsage().rss / 1e6);
/** Two strings of 150 megabytes, which without a bound cost this process about 800 megabytes. */
const HUGE = "const big = 'x'.repeat(150e6);";
const MOST_GROWTH_MB = 150;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a page that logs very large texts', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 20_000, requestTimeoutMs: 8000 },
      routes: () => ({
        '/quiet': html('<p>quiet</p>', 'Quiet'),
        '/main': html(() => `<script>${HUGE} console.log(big); console.error(big);</script>`),
        '/error': html(() => `<script>${HUGE} console.warn(new Error(big));</script>`),
        '/frame': html(
          () => `<script>${HUGE}
            const frame = document.createElement('iframe');
            document.body.append(frame);
            frame.contentWindow.console.log(big);
            window[0].console.log(big);
            frame.contentWindow.console.error(big);</script>`,
        ),
      }),
    });

    it.each([
      ['its own console', '/main'],
      ['an error', '/error'],
      ['the console of a frame it made, by its window and by its number', '/frame'],
    ])(
      'costs this process next to nothing when it is logged to %s',
      async (_name, path) => {
        await world.page.goto({ url: world.server.url('/quiet'), signal: never });
        await pause(300);

        const before = hostMegabytes();

        await world.page.goto({ url: world.server.url(path), signal: never });
        await pause(2500);

        const { entries } = await world.page.takeConsole();

        expect(hostMegabytes() - before).toBeLessThan(MOST_GROWTH_MB);
        expect(entries.length).toBeGreaterThanOrEqual(1);
        expect(entries.every((entry) => !('text' in entry) || entry.text.length <= 501)).toBe(true);
      },
      60_000,
    );
  },
);
