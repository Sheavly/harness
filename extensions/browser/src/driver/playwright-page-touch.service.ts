import type { CDPSession } from 'playwright-core';
import type { PagePoint, TouchGesture } from './browser-driver.types.js';
import {
  DOUBLE_TAP_GAP_MS,
  FINGER_GAP,
  FLING_SPEED,
  FLING_STOP_MS,
  MAX_GESTURE_MS,
  MAX_TOUCH_STEPS,
  MIN_TOUCH_DURATION_MS,
  PINCH_START_HALF,
  TOUCH_STEP_MS,
} from './driver.constants.js';
import { checkpoint, pause } from './driver-timing.helper.js';

/** One finger of a gesture: where it is, as the browser's touch events say it. */
type Finger = { id: number; x: number; y: number };

/** What a gesture needs besides itself: where it is aimed, the channel to the browser, and when to stop. */
type Performing = {
  gesture: TouchGesture;
  at: PagePoint;
  session: CDPSession;
  signal: AbortSignal;
};

/**
 * Gestures of fingers, made through the browser's own input channel (a CDP session), so that a
 * page gets touch events, and the pointer events and the click of a touch, as a screen gives them.
 * A tap, a swipe, two fingers moving together and a rotation are touch points moved here, a step
 * at a time on a clock; a pinch is the one gesture the browser makes itself. A gesture that
 * stops half way (aborted, or failed) lifts its fingers first, and the session is the one of a
 * page that has touch on: this class never opens one.
 */
export class PageTouch {
  /**
   * The points a gesture reaches besides the one it begins at: none of them may be off the page, so
   * a finger is never put where a page cannot have it (a swipe's end, the far side of two fingers,
   * the four extremes of the circle a rotation turns on).
   */
  endsOf(params: { gesture: TouchGesture; at: PagePoint }): PagePoint[] {
    const { gesture, at } = params;

    switch (gesture.kind) {
      case 'swipe':
        return [{ x: at.x + gesture.dx, y: at.y + gesture.dy }];
      case 'pinch':
        return [-1, 1].flatMap((side) => [
          { x: at.x + side * PINCH_START_HALF, y: at.y },
          { x: at.x + side * PINCH_START_HALF * gesture.scale, y: at.y },
        ]);
      case 'two-finger':
        return [-FINGER_GAP, FINGER_GAP].flatMap((gap) => [
          { x: at.x + gap, y: at.y },
          { x: at.x + gap + gesture.dx, y: at.y + gesture.dy },
        ]);
      case 'rotate':
        return [
          { x: at.x + gesture.radius, y: at.y },
          { x: at.x - gesture.radius, y: at.y },
          { x: at.x, y: at.y + gesture.radius },
          { x: at.x, y: at.y - gesture.radius },
        ];
      default:
        return [];
    }
  }

  async perform(params: Performing): Promise<void> {
    const { gesture, at } = params;

    switch (gesture.kind) {
      case 'tap':
        await this.tap({ ...params, taps: gesture.taps, holdMs: gesture.holdMs });

        return;
      case 'swipe':
        await this.swipe({
          ...params,
          dx: gesture.dx,
          dy: gesture.dy,
          speed: gesture.speed,
          fling: gesture.fling,
        });

        return;

      case 'pinch': {
        const change = PINCH_START_HALF * (gesture.scale - 1);

        await this.move({
          ...params,
          durationMs: ((2 * Math.abs(change)) / gesture.speed) * 1000,
          fingersAt: (progress) => [
            { id: 1, x: at.x - PINCH_START_HALF - change * progress, y: at.y },
            { id: 2, x: at.x + PINCH_START_HALF + change * progress, y: at.y },
          ],
        });

        return;
      }

      case 'two-finger':
        await this.move({
          ...params,
          durationMs: gesture.durationMs,
          fingersAt: (progress) => [
            {
              id: 1,
              x: at.x - FINGER_GAP + gesture.dx * progress,
              y: at.y + gesture.dy * progress,
            },
            {
              id: 2,
              x: at.x + FINGER_GAP + gesture.dx * progress,
              y: at.y + gesture.dy * progress,
            },
          ],
        });

        return;
      case 'rotate':
        await this.move({
          ...params,
          durationMs: gesture.durationMs,
          fingersAt: (progress) => {
            const angle = (gesture.degrees * progress * Math.PI) / 180;
            const offset = {
              x: Math.cos(angle) * gesture.radius,
              y: Math.sin(angle) * gesture.radius,
            };

            return [
              { id: 1, x: at.x + offset.x, y: at.y + offset.y },
              { id: 2, x: at.x - offset.x, y: at.y - offset.y },
            ];
          },
        });
    }
  }

  /** One touch event with the fingers given (none for an end). */
  private send(params: {
    session: CDPSession;
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel';
    fingers: Finger[];
  }): Promise<unknown> {
    const { session, type, fingers } = params;

    return session.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: type === 'touchStart' || type === 'touchMove' ? fingers : [],
    });
  }

  /** A finger down and up, once or twice, the first held for `holdMs`: a tap, a double tap, a long press. */
  private async tap(params: Performing & { taps: 1 | 2; holdMs: number }): Promise<void> {
    const { session, signal, at } = params;
    const finger = [{ id: 1, x: at.x, y: at.y }];

    for (let tap = 0; tap < params.taps; tap += 1) {
      checkpoint(signal);
      await this.send({ session, type: 'touchStart', fingers: finger });

      let lifted = false;

      try {
        await pause({ ms: params.holdMs, signal });
        lifted = true;
      } finally {
        // A finger that is taken away because the call stopped is cancelled, and gives no click.
        await this.send({ session, type: lifted ? 'touchEnd' : 'touchCancel', fingers: [] });
      }

      await pause({ ms: DOUBLE_TAP_GAP_MS, signal });
    }
  }

  /**
   * One finger from the point to a point `dx` and `dy` away, at `speed` pixels a second (a fling
   * at least as fast as `FLING_SPEED`, and let go while moving). A swipe stops for a moment before
   * the finger leaves, so the page sees a drag and not a throw.
   */
  private async swipe(
    params: Performing & { dx: number; dy: number; speed: number; fling: boolean },
  ): Promise<void> {
    const { at, dx, dy, fling } = params;
    const speed = fling ? Math.max(params.speed, FLING_SPEED) : params.speed;

    await this.move({
      ...params,
      durationMs: (Math.hypot(dx, dy) / speed) * 1000,
      settleMs: fling ? 0 : FLING_STOP_MS,
      fingersAt: (progress) => [{ id: 1, x: at.x + dx * progress, y: at.y + dy * progress }],
    });
  }

  /**
   * Puts fingers down where `at(0)` says, moves them to `at(1)` in steps over the time (kept
   * between the least and the most a gesture may take), and lifts them: whether the gesture ends,
   * is aborted or fails. The abort is looked for at every step.
   */
  private async move(
    params: Performing & {
      durationMs: number;
      settleMs?: number;
      fingersAt: (progress: number) => Finger[];
    },
  ): Promise<void> {
    const { session, signal } = params;
    const duration = Math.min(MAX_GESTURE_MS, Math.max(MIN_TOUCH_DURATION_MS, params.durationMs));
    const steps = Math.min(MAX_TOUCH_STEPS, Math.max(3, Math.ceil(duration / TOUCH_STEP_MS)));

    checkpoint(signal);
    await this.send({ session, type: 'touchStart', fingers: params.fingersAt(0) });

    let finished = false;

    try {
      for (let step = 1; step <= steps; step += 1) {
        await pause({ ms: duration / steps, signal });
        await this.send({ session, type: 'touchMove', fingers: params.fingersAt(step / steps) });
      }

      await pause({ ms: params.settleMs ?? 0, signal });
      finished = true;
    } finally {
      // A gesture that stops half way cancels its fingers and gives the page no click.
      await this.send({ session, type: finished ? 'touchEnd' : 'touchCancel', fingers: [] });
    }
  }
}
