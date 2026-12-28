import { describe, expect, it } from 'vitest';
import { eventLogPage, ofType, readLog } from '../../testing/event-log.fake.js';
import { at, clickOnce, plainDevice } from '../../testing/page-calls.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { never, pause } from '../../testing/pause.fake.js';
import type { LoggedEvent } from '../../testing/testing.types.js';
import type { PagePoint, TouchGesture } from '../browser-driver.types.js';

const executable = await findSystemBrowser();
const PHONE = { width: 390, height: 844, touch: true, mobile: true, deviceScaleFactor: 3 };
/** A page whose every mouse move takes 25 ms to handle, so a drag takes long enough to be stopped half way. */
const SLOW_MOVES = `<script>addEventListener('mousemove', () => { const end = performance.now() + 25; while (performance.now() < end) {} });</script>`;

describe.skipIf(!executable)(
  realBrowserTitle({
    title: 'what a call that is cancelled or runs out of time leaves on the page',
    executable,
  }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      // A call has 1.2 seconds, plus one, before it runs out of time.
      limits: { actionTimeoutMs: 1200, requestTimeoutMs: 4000 },
      routes: () => ({
        '/log': html(() => eventLogPage()),
        '/slow': html(() => eventLogPage(SLOW_MOVES)),
      }),
    });

    const open = async (params: { path?: string; touch?: boolean } = {}) => {
      await world.page.resize({
        device: params.touch === true ? PHONE : plainDevice(800, 600),
        signal: never,
      });
      await world.page.goto({ url: world.server.url(params.path ?? '/log'), signal: never });
    };
    const events = () => readLog({ page: world.page, signal: never });
    /** Cancels the signal of a call after \`ms\`. */
    const cancelAfter = (ms: number) => {
      const control = new AbortController();

      setTimeout(() => control.abort(), ms);

      return control.signal;
    };

    /**
     * Runs a call that is cancelled, and says what the page had seen when it returned and that
     * nothing came after: the log read then is the log read after the page had time to show more.
     */
    async function afterStop(call: Promise<unknown>): Promise<LoggedEvent[]> {
      const failure = (await call.catch((caughtError: unknown) => caughtError)) as {
        code?: string;
      };

      expect(['cancelled', 'timed-out']).toContain(failure.code);

      const atReturn = await events();

      await pause(900);
      expect(await events()).toEqual(atReturn);

      return atReturn;
    }

    const typing = (text: string, signal: AbortSignal) =>
      world.page.key({ stroke: { action: 'type', text, delayMs: 100 }, signal });

    it('stops typing when the call is cancelled, and no more keys reach the page', async () => {
      await open();

      const log = await afterStop(typing('x'.repeat(100), cancelAfter(450)));
      const typed = ofType(log, 'keydown').length;

      expect(typed).toBeGreaterThan(1);
      expect(typed).toBeLessThan(15);
    });

    it('stops typing when the call runs out of time, and no more keys reach the page', async () => {
      await open();

      const log = await afterStop(typing('x'.repeat(100), never));

      expect(ofType(log, 'keydown').length).toBeLessThan(40);
    });

    it('types nothing when the call is cancelled before the first key, with no delay between keys', async () => {
      await open();

      const control = new AbortController();

      control.abort();

      const log = await afterStop(
        world.page.key({
          stroke: { action: 'type', text: 'x'.repeat(50), delayMs: 0 },
          signal: control.signal,
        }),
      );

      expect(ofType(log, 'keydown')).toEqual([]);
    });

    it('stops a long text typed with no delay between keys when the call is cancelled, and no more keys reach the page', async () => {
      await open();

      const log = await afterStop(
        world.page.key({
          stroke: { action: 'type', text: 'x'.repeat(5000), delayMs: 0 },
          signal: cancelAfter(150),
        }),
      );
      const typed = ofType(log, 'keydown').length;

      expect(typed).toBeGreaterThan(0);
      expect(typed).toBeLessThan(5000);
    });

    it('lets nothing of an earlier call land during a later one', async () => {
      await open();

      const earlier = await afterStop(typing('x'.repeat(100), cancelAfter(300)));

      await world.page.key({ stroke: { action: 'type', text: 'zz', delayMs: 0 }, signal: never });

      const keys = ofType(await events(), 'keydown').map((entry) => entry.key);

      expect(keys.slice(ofType(earlier, 'keydown').length)).toEqual(['z', 'z']);
    });

    it('lets go of a button held for 5 seconds at once when the call is cancelled, and does no more', async () => {
      await open();

      const log = await afterStop(
        world.page.click({
          target: at(100, 100),
          options: { ...clickOnce(), holdMs: 5000 },
          signal: cancelAfter(300),
        }),
      );

      expect(ofType(log, 'mousedown')).toHaveLength(1);
      expect(ofType(log, 'mouseup')).toHaveLength(1);
      expect(ofType(log, 'mouseup')[0]!.t - ofType(log, 'mousedown')[0]!.t).toBeLessThan(1500);
      // The browser makes a click of a press and a release in one place, however soon: a click
      // that ended early, and one only (a release with a click count of 0 gives the same).
      expect(ofType(log, 'click')).toHaveLength(1);
    });

    it('lets go of Shift after a click, and after a click that was cancelled', async () => {
      await open();
      await world.page.click({
        target: at(100, 100),
        options: { ...clickOnce(), shift: true },
        signal: never,
      });
      expect(ofType(await events(), 'keyup').map((entry) => entry.key)).toEqual(['Shift']);

      await open();

      const log = await afterStop(
        world.page.click({
          target: at(100, 100),
          options: { ...clickOnce(), shift: true, holdMs: 5000 },
          signal: cancelAfter(300),
        }),
      );

      expect(ofType(log, 'keydown').map((entry) => entry.key)).toEqual(['Shift']);
      expect(ofType(log, 'keyup').map((entry) => entry.key)).toEqual(['Shift']);
    });

    it('drops a drag that is cancelled half way back where it began, and moves no more', async () => {
      await open({ path: '/slow' });

      const log = await afterStop(
        world.page.drag({
          from: at(50, 50),
          to: { kind: 'offset', dx: 400, dy: 300 },
          signal: cancelAfter(150),
        }),
      );

      expect(ofType(log, 'mouseup')[0]).toMatchObject({ x: 50, y: 50 });
      expect(ofType(log, 'mousemove').length).toBeLessThan(8);
    });

    it('drops a path that is cancelled half way back where it began, and moves no more', async () => {
      await open({ path: '/slow' });

      const points: PagePoint[] = Array.from({ length: 40 }, (_unused, index) => ({
        x: 20 + index * 10,
        y: 20 + index * 5,
      }));
      const log = await afterStop(world.page.path({ points, signal: cancelAfter(200) }));

      expect(ofType(log, 'mouseup')[0]).toMatchObject({ x: 20, y: 20 });
      expect(ofType(log, 'mousemove').length).toBeLessThan(39);
    });

    it.each([
      ['a press that is held', { kind: 'tap', at: at(200, 300), taps: 1, holdMs: 5000 }],
      ['a swipe', { kind: 'swipe', at: at(300, 400), dx: -250, dy: 0, speed: 100, fling: false }],
      [
        'two fingers moving',
        { kind: 'two-finger', at: at(195, 300), dx: 0, dy: 300, durationMs: 4000 },
      ],
      ['a pinch', { kind: 'pinch', at: at(195, 400), scale: 3, speed: 60 }],
    ] satisfies [string, TouchGesture][])(
      'cancels the fingers of %s when the call is cancelled, with no click and nothing after',
      async (_name, gesture) => {
        await open({ touch: true });

        const log = await afterStop(world.page.touch({ gesture, signal: cancelAfter(350) }));

        expect(ofType(log, 'touchcancel').length).toBeGreaterThanOrEqual(1);
        expect(ofType(log, 'touchend')).toHaveLength(0);
        expect(ofType(log, 'click')).toHaveLength(0);
      },
    );
  },
);
