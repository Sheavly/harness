import { describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The reference a snapshot gives the element whose line names `label`. */
function refNamed(snapshot: string, label: string): string {
  const line = snapshot
    .split('\n')
    .find((each) => each.includes(`"${label}"`) || each.endsWith(`: ${label}`));
  const ref = line === undefined ? undefined : /\[ref=([A-Za-z0-9]+)\]/u.exec(line)?.[1];

  if (ref === undefined) {
    throw new Error(`no element named ${label} in:\n${snapshot}`);
  }

  return ref;
}

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'acting on a page with the pointer', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 8000, requestTimeoutMs: 4000 },
      routes: () => ({
        '/menu': html(
          () => `<style>#sub { display: none } #menu:hover + #sub { display: block }</style>
            <button id="menu">Menu</button>
            <ul id="sub"><li><a href="#one">Hidden item</a></li></ul>`,
        ),
        '/long': html(
          () => `<body style="margin:0"><button id="top">Top button</button>
            <div style="height: 6000px"></div><h2 id="end">The end</h2>
            <script>
              const show = () => { document.title = 'y=' + Math.round(scrollY) + ' x=' + Math.round(scrollX); };
              addEventListener('scroll', show); show();
            </script></body>`,
        ),
        '/drag': html(
          () => `<input id="r" type="range" min="0" max="100" value="0" aria-label="Volume">
            <div id="src" draggable="true" style="width:80px;height:40px;background:#9cf">Card</div>
            <div id="dst" style="width:120px;height:60px;background:#fc9">Zone</div>
            <script>
              const note = (text) => { document.title = text; };
              r.addEventListener('input', () => note('value=' + r.value));
              dst.addEventListener('dragover', (event) => event.preventDefault());
              dst.addEventListener('drop', (event) => { event.preventDefault(); note('dropped'); });
            </script>`,
        ),
      }),
    });

    const refFor = async (label: string) =>
      refNamed(await world.page.snapshot({ maxBytes: 20_000, signal: never }), label);

    it('opens a menu that shows only on hover, and the snapshot shows it', async () => {
      await world.page.goto({ url: world.server.url('/menu'), signal: never });
      expect(await world.page.snapshot({ maxBytes: 20_000, signal: never })).not.toContain(
        'Hidden item',
      );

      await world.page.hover({ ref: await refFor('Menu'), signal: never });

      expect(await world.page.snapshot({ maxBytes: 20_000, signal: never })).toContain(
        'Hidden item',
      );
    });

    it('fails for a reference that names no element', async () => {
      await world.page.goto({ url: world.server.url('/menu'), signal: never });

      await expect(world.page.hover({ ref: 'e999', signal: never })).rejects.toMatchObject({
        code: 'element-not-found',
      });
    });

    it('scrolls a long page by a direction, and back, and to an element', async () => {
      await world.page.goto({ url: world.server.url('/long'), signal: never });

      await world.page.scroll({
        target: { kind: 'direction', direction: 'down', pixels: 1000 },
        signal: never,
      });
      expect((await world.page.location()).title).toBe('y=1000 x=0');

      await world.page.scroll({
        target: { kind: 'direction', direction: 'up', pixels: 400 },
        signal: never,
      });
      expect((await world.page.location()).title).toBe('y=600 x=0');

      await world.page.scroll({
        target: { kind: 'element', ref: await refFor('The end') },
        signal: never,
      });
      expect(Number(/y=(\d+)/u.exec((await world.page.location()).title)?.[1])).toBeGreaterThan(
        5000,
      );
    });

    it('shows what scrolled into view in a screenshot, which a page at the top does not', async () => {
      await world.page.goto({ url: world.server.url('/long'), signal: never });

      const top = await world.page.screenshot({ maxBytes: 1_000_000, signal: never });

      await world.page.scroll({
        target: { kind: 'direction', direction: 'down', pixels: 6000 },
        signal: never,
      });

      const bottom = await world.page.screenshot({ maxBytes: 1_000_000, signal: never });

      expect(Buffer.from(top).equals(Buffer.from(bottom))).toBe(false);
    });

    it('moves a slider by an offset', async () => {
      await world.page.goto({ url: world.server.url('/drag'), signal: never });
      await world.page.drag({
        from: await refFor('Volume'),
        to: { kind: 'offset', dx: 200, dy: 0 },
        signal: never,
      });
      await wait(100);

      expect((await world.page.location()).title).toBe('value=100');
    });

    it('drops an element on another', async () => {
      await world.page.goto({ url: world.server.url('/drag'), signal: never });
      await world.page.drag({
        from: await refFor('Card'),
        to: { kind: 'element', ref: await refFor('Zone') },
        signal: never,
      });
      await wait(100);

      expect((await world.page.location()).title).toBe('dropped');
    });
  },
);
