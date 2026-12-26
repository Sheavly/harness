import { describe, expect, it } from 'vitest';
import type { TouchGesture } from '../browser-driver.types.js';
import { eventLogPage, ofType, readLog } from '../../testing/event-log.fake.js';
import type { LoggedEvent } from '../../testing/testing.types.js';
import { plainDevice } from '../../testing/page-calls.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const PHONE = { width: 390, height: 844, touch: true, mobile: true, deviceScaleFactor: 3 };
const at = (x: number, y: number) => ({ kind: 'point', x, y }) as const;

/** How far apart the first two fingers of a touch event are. */
function spread(entry: LoggedEvent): number {
  const [first, second] = entry.touches ?? [];

  return Math.hypot(second![0] - first![0], second![1] - first![1]);
}

/** The angle, in degrees, of the line from the first finger to the second. */
function angle(entry: LoggedEvent): number {
  const [first, second] = entry.touches ?? [];

  return (Math.atan2(second![1] - first![1], second![0] - first![0]) * 180) / Math.PI;
}

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'fingers on a touch screen, as the page sees them', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 8000, requestTimeoutMs: 4000 },
      routes: () => ({ '/log': html(() => eventLogPage()) }),
    });

    const open = async (device = PHONE) => {
      await world.page.resize({ device, signal: never });
      await world.page.goto({ url: world.server.url('/log'), signal: never });
    };
    const touch = (gesture: TouchGesture) => world.page.touch({ gesture, signal: never });
    const events = () => readLog({ page: world.page, signal: never });
    const fingers = (log: readonly LoggedEvent[], type: string) =>
      ofType(log, type).filter((entry) => (entry.touches?.length ?? 0) > 0);

    it('taps: touch events, the pointer events of a finger, and a click', async () => {
      await open();
      await touch({ kind: 'tap', at: at(200, 300), taps: 1, holdMs: 0 });

      const log = await events();

      expect(ofType(log, 'touchstart')).toHaveLength(1);
      expect(ofType(log, 'touchstart')[0]!.touches).toEqual([[200, 300]]);
      expect(ofType(log, 'touchend')).toHaveLength(1);
      expect(ofType(log, 'pointerdown')[0]).toMatchObject({ pointerType: 'touch' });
      expect(ofType(log, 'click')).toHaveLength(1);
    });

    it('double taps: two taps, one after the other', async () => {
      await open();
      await touch({ kind: 'tap', at: at(200, 300), taps: 2, holdMs: 0 });

      const log = await events();

      expect(ofType(log, 'touchstart')).toHaveLength(2);
      expect(ofType(log, 'touchend')).toHaveLength(2);
      expect(ofType(log, 'click')).toHaveLength(2);
    });

    it('long presses: the finger stays down for the time asked', async () => {
      await open();
      await touch({ kind: 'tap', at: at(200, 300), taps: 1, holdMs: 900 });

      const log = await events();

      expect(
        ofType(log, 'touchend')[0]!.t - ofType(log, 'touchstart')[0]!.t,
      ).toBeGreaterThanOrEqual(800);
    });

    it.each([
      ['left', -150, 0],
      ['right', 150, 0],
      ['up', 0, -150],
      ['down', 0, 150],
    ] as const)('swipes %s: the finger moves that way by that far', async (_way, dx, dy) => {
      await open();
      await touch({ kind: 'swipe', at: at(200, 400), dx, dy, speed: 1200, fling: false });

      const moves = fingers(await events(), 'touchmove');
      const last = moves.at(-1)!.touches![0]!;

      expect(moves.length).toBeGreaterThan(3);
      expect(last[0] - 200).toBeCloseTo(dx, -1);
      expect(last[1] - 400).toBeCloseTo(dy, -1);
    });

    it('flings: the same way, much faster than a slow swipe', async () => {
      const timeOf = async (gesture: TouchGesture) => {
        await open();
        await touch(gesture);

        const log = await events();

        return ofType(log, 'touchend')[0]!.t - ofType(log, 'touchstart')[0]!.t;
      };
      const slow = await timeOf({
        kind: 'swipe',
        at: at(300, 400),
        dx: -250,
        dy: 0,
        speed: 300,
        fling: false,
      });
      const fast = await timeOf({
        kind: 'swipe',
        at: at(300, 400),
        dx: -250,
        dy: 0,
        speed: 1200,
        fling: true,
      });

      expect(slow).toBeGreaterThan(500);
      expect(fast).toBeLessThan(slow / 2);
    });

    it.each([
      ['in', 2, (before: number, after: number) => after / before > 1.5],
      ['out', 0.5, (before: number, after: number) => after / before < 0.7],
    ] as const)(
      'pinches %s: two fingers, further apart or closer together',
      async (_way, scale, holds) => {
        await open();
        await touch({ kind: 'pinch', at: at(195, 400), scale, speed: 800 });

        const moves = fingers(await events(), 'touchmove').filter(
          (entry) => entry.touches!.length === 2,
        );

        expect(moves.length).toBeGreaterThan(2);
        expect(holds(spread(moves[0]!), spread(moves.at(-1)!))).toBe(true);
      },
    );

    it('scrolls with two fingers: both move together, the way asked', async () => {
      await open();
      await touch({ kind: 'two-finger', at: at(195, 300), dx: 0, dy: 200, durationMs: 400 });

      const log = await events();
      // Each finger that lands is a touchstart of its own: the last one has both.
      const start = ofType(log, 'touchstart').at(-1)!;
      const moves = fingers(log, 'touchmove');
      const last = moves.at(-1)!.touches!;

      expect(start.touches).toHaveLength(2);
      expect(last.map((finger) => finger[1] - 300)).toEqual([200, 200]);
      expect(last.map((finger) => finger[0])).toEqual(start.touches!.map((finger) => finger[0]));
      // Each finger leaves with a touchend of its own, and the last leaves none on the page.
      expect(ofType(log, 'touchend')).toHaveLength(2);
      expect(ofType(log, 'touchend').at(-1)!.touches).toEqual([]);
    });

    it('rotates: the line between two fingers turns by the angle asked, the radius staying', async () => {
      await open();
      await touch({ kind: 'rotate', at: at(195, 400), degrees: 90, radius: 80, durationMs: 400 });

      const moves = fingers(await events(), 'touchmove').filter(
        (entry) => entry.touches!.length === 2,
      );
      const turned = angle(moves.at(-1)!) - angle(moves[0]!);

      expect(Math.abs(turned)).toBeGreaterThan(70);
      expect(Math.abs(turned)).toBeLessThan(100);
      expect(Math.round(spread(moves.at(-1)!))).toBe(160);
    });

    it('lifts every finger when a gesture is aborted half way', async () => {
      await open();

      const stop = new AbortController();
      const pending = world.page.touch({
        gesture: { kind: 'two-finger', at: at(195, 300), dx: 0, dy: 200, durationMs: 4000 },
        signal: stop.signal,
      });

      setTimeout(() => stop.abort(), 400);
      await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
      await new Promise((resolve) => setTimeout(resolve, 300));

      expect(ofType(await events(), 'touchcancel').length).toBeGreaterThanOrEqual(1);
    });

    it.each([
      ['a tap past the right edge', { kind: 'tap', at: at(390, 100), taps: 1, holdMs: 0 }],
      ['a tap below the bottom', { kind: 'tap', at: at(100, 844), taps: 1, holdMs: 0 }],
      [
        'a swipe that ends off the page',
        { kind: 'swipe', at: at(300, 400), dx: 200, dy: 0, speed: 1200, fling: false },
      ],
      [
        'a two-finger scroll that ends off the page',
        { kind: 'two-finger', at: at(195, 800), dx: 0, dy: 100, durationMs: 300 },
      ],
      [
        'a rotation whose fingers leave the page',
        { kind: 'rotate', at: at(30, 400), degrees: 90, radius: 80, durationMs: 300 },
      ],
    ] as const)('refuses %s, and no finger touches the page', async (_name, gesture) => {
      await open();

      await expect(touch(gesture)).rejects.toMatchObject({ code: 'point-outside' });
      expect(await events()).toEqual([]);
    });

    it.each([
      ['a page area of a plain size', plainDevice(390, 844), false],
      [
        'a phone layout with no touch: the layout alone is no finger',
        { ...PHONE, touch: false },
        false,
      ],
      ['touch that was turned off again after it was on', plainDevice(800, 600), true],
    ])('says touch is off for %s, and the page gets no finger', async (_name, device, wasOn) => {
      if (wasOn) {
        await open();
      }

      await open(device);

      await expect(
        touch({ kind: 'tap', at: at(100, 100), taps: 1, holdMs: 0 }),
      ).rejects.toMatchObject({ code: 'touch-off' });
      expect(await events()).toEqual([]);
    });

    it('stops a swipe for a moment before the finger leaves, and lets a fling leave moving', async () => {
      const gapOf = async (fling: boolean) => {
        await open();
        await touch({ kind: 'swipe', at: at(300, 400), dx: -200, dy: 0, speed: 800, fling });

        const log = await events();

        return ofType(log, 'touchend')[0]!.t - fingers(log, 'touchmove').at(-1)!.t;
      };

      expect(await gapOf(false)).toBeGreaterThanOrEqual(100);
      expect(await gapOf(true)).toBeLessThan(60);
    });
  },
);
