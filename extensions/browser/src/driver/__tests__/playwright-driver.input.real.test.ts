import { describe, expect, it } from 'vitest';
import { eventLogPage, ofType, readLog } from '../../testing/event-log.fake.js';
import { at, clickOnce, element, plainDevice } from '../../testing/page-calls.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { never, pause } from '../../testing/pause.fake.js';
import { refNamed } from '../../testing/snapshot-ref.fake.js';

const executable = await findSystemBrowser();

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'the mouse and the keyboard, as the page sees them', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 8000, requestTimeoutMs: 4000 },
      routes: () => ({
        '/log': html(() =>
          eventLogPage(
            '<button style="position:fixed;left:300px;top:300px;width:100px;height:40px">Go</button>',
          ),
        ),
        '/link': html(() =>
          eventLogPage(
            '<a href="/other" target="_blank" style="position:fixed;left:0;top:0;width:200px;height:50px">go</a>',
          ),
        ),
        '/other': html('<p>other</p>', 'Other'),
      }),
    });

    const open = async (path: string) => {
      await world.page.resize({ device: plainDevice(800, 600), signal: never });
      await world.page.goto({ url: world.server.url(path), signal: never });
    };
    const events = () => readLog({ page: world.page, signal: never });
    const click = (params: {
      x: number;
      y: number;
      button?: 'left' | 'right' | 'middle';
      clicks?: 1 | 2 | 3;
      holdMs?: number;
      shift?: boolean;
    }) =>
      world.page.click({
        target: at(params.x, params.y),
        options: { ...clickOnce(), ...params },
        signal: never,
      });

    it('makes a double click: two clicks and one dblclick', async () => {
      await open('/log');
      await click({ x: 100, y: 100, clicks: 2 });

      const log = await events();

      expect(ofType(log, 'click')).toHaveLength(2);
      expect(ofType(log, 'dblclick')).toHaveLength(1);
      expect(ofType(log, 'dblclick')[0]).toMatchObject({ x: 100, y: 100 });
    });

    it('makes a triple click, and a double click on an element a snapshot named', async () => {
      await open('/log');
      await click({ x: 100, y: 100, clicks: 3 });
      expect(ofType(await events(), 'click')).toHaveLength(3);

      await open('/log');

      const ref = refNamed(await world.page.snapshot({ maxBytes: 20_000, signal: never }), 'Go');

      await world.page.click({
        target: element(ref),
        options: { ...clickOnce(), clicks: 2 },
        signal: never,
      });
      expect(ofType(await events(), 'dblclick')).toHaveLength(1);
    });

    it('makes a right click: the page gets the context menu, and no menu opens', async () => {
      await open('/log');
      await click({ x: 120, y: 90, button: 'right' });

      const log = await events();

      expect(ofType(log, 'mousedown')[0]).toMatchObject({ button: 2 });
      expect(ofType(log, 'contextmenu')).toHaveLength(1);
      expect(ofType(log, 'click')).toHaveLength(0);
    });

    it('makes a middle click: an auxclick of button 1', async () => {
      await open('/log');
      await click({ x: 120, y: 90, button: 'middle' });

      const log = await events();

      expect(ofType(log, 'mousedown')[0]).toMatchObject({ button: 1 });
      expect(ofType(log, 'auxclick')[0]).toMatchObject({ button: 1 });
    });

    it('holds the button for the time asked, a press that is long', async () => {
      await open('/log');
      await click({ x: 100, y: 100, holdMs: 700 });

      const log = await events();

      expect(ofType(log, 'mouseup')[0]!.t - ofType(log, 'mousedown')[0]!.t).toBeGreaterThanOrEqual(
        650,
      );
    });

    it('clicks with Shift held when asked, and without it when not', async () => {
      await open('/log');
      await click({ x: 100, y: 100 });
      await click({ x: 100, y: 100, shift: true });

      expect(ofType(await events(), 'click').map((entry) => entry.shift)).toEqual([false, true]);
    });

    it('turns the wheel by the amounts given, over a point', async () => {
      await open('/log');
      await world.page.wheel({ at: { x: 50, y: 60 }, dx: -40, dy: 300, signal: never });

      expect(ofType(await events(), 'wheel')[0]).toMatchObject({
        x: 50,
        y: 60,
        deltaX: -40,
        deltaY: 300,
      });
    });

    it('makes a path of the mouse: down at the first point, through the others, up at the last', async () => {
      await open('/log');
      await world.page.path({
        points: [
          { x: 20, y: 30 },
          { x: 100, y: 100 },
          { x: 200, y: 150 },
        ],
        signal: never,
      });

      const log = await events();

      expect(ofType(log, 'mousedown')[0]).toMatchObject({ x: 20, y: 30 });
      expect(ofType(log, 'mousemove').map((entry) => [entry.x, entry.y])).toContainEqual([
        100, 100,
      ]);
      expect(ofType(log, 'mouseup')[0]).toMatchObject({ x: 200, y: 150 });
    });

    it('drags from a point to a point, and by an offset, in steps', async () => {
      await open('/log');
      await world.page.drag({ from: at(50, 50), to: at(250, 150), signal: never });
      await world.page.drag({
        from: at(300, 400),
        to: { kind: 'offset', dx: -60, dy: 20 },
        signal: never,
      });

      const log = await events();
      const ups = ofType(log, 'mouseup');

      expect(ups[0]).toMatchObject({ x: 250, y: 150 });
      expect(ups[1]).toMatchObject({ x: 240, y: 420 });
      expect(ofType(log, 'mousemove').length).toBeGreaterThan(10);
    });

    it('holds a key down and lets it up, and types a text key by key with the delay between', async () => {
      await open('/log');
      await world.page.key({ stroke: { action: 'down', key: 'Shift' }, signal: never });
      await world.page.key({ stroke: { action: 'up', key: 'Shift' }, signal: never });
      await world.page.key({
        stroke: { action: 'type', text: 'abc', delayMs: 100 },
        signal: never,
      });

      const log = await events();
      const downs = ofType(log, 'keydown');

      expect(downs.map((entry) => entry.key)).toEqual(['Shift', 'a', 'b', 'c']);
      expect(ofType(log, 'keyup').map((entry) => entry.key)).toEqual(['Shift', 'a', 'b', 'c']);
      expect(downs[3]!.t - downs[1]!.t).toBeGreaterThanOrEqual(180);
    });

    it.each([
      ['past the right edge', 800, 100],
      ['below the bottom', 100, 600],
      ['left of the page', -1, 100],
      ['far off', 100_000, 100_000],
    ])('refuses a point %s, and the page gets nothing', async (_name, x, y) => {
      await open('/log');

      await expect(click({ x, y })).rejects.toMatchObject({ code: 'point-outside' });
      await expect(world.page.hover({ target: at(x, y), signal: never })).rejects.toMatchObject({
        code: 'point-outside',
      });
      await expect(
        world.page.path({
          points: [
            { x: 10, y: 10 },
            { x, y },
          ],
          signal: never,
        }),
      ).rejects.toMatchObject({ code: 'point-outside' });
      expect(await events()).toEqual([]);
    });

    it.each([
      ['a click with Shift (which opens a window)', { shift: true }],
      ['a middle click (which opens a tab)', { button: 'middle' as const }],
    ])('contains what opens a window: %s on a link to a new tab', async (_name, extra) => {
      await open('/link');
      world.server.hits.length = 0;
      await click({ x: 10, y: 10, ...extra });

      for (let waited = 0; world.browser.pageCount() > 1 && waited < 4000; waited += 100) {
        await pause(100);
      }

      expect(world.browser.pageCount()).toBe(1);
      expect(world.server.hits).not.toContain('/other');
      expect((await world.page.location()).url).toContain('/link');
    });
  },
);
