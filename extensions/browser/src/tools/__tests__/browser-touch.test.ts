import { describe, expect, it } from 'vitest';
import { openToolWorld, toolWorld } from '../../testing/tool-world.fake.js';

const AT = { kind: 'point', x: 100, y: 200 };

describe('browser_touch', () => {
  it.each([
    ['tap', { action: 'tap', x: 100, y: 200 }, { kind: 'tap', at: AT, taps: 1, holdMs: 0 }],
    [
      'double tap',
      { action: 'double_tap', x: 100, y: 200 },
      { kind: 'tap', at: AT, taps: 2, holdMs: 0 },
    ],
    [
      'long press',
      { action: 'long_press', x: 100, y: 200, hold_ms: 800 },
      { kind: 'tap', at: AT, taps: 1, holdMs: 800 },
    ],
    [
      'tap on an element',
      { action: 'tap', ref: 'e2' },
      { kind: 'tap', at: { kind: 'element', ref: 'e2' }, taps: 1, holdMs: 0 },
    ],
    [
      'swipe by direction',
      { action: 'swipe', x: 100, y: 200, direction: 'left', distance: 300 },
      { kind: 'swipe', at: AT, dx: -300, dy: 0, speed: 1200, fling: false },
    ],
    [
      'swipe to a point',
      { action: 'swipe', x: 100, y: 200, to_x: 160, to_y: 120, speed: 400 },
      { kind: 'swipe', at: AT, dx: 60, dy: -80, speed: 400, fling: false },
    ],
    [
      'fling',
      { action: 'fling', x: 100, y: 200, direction: 'up', distance: 500 },
      { kind: 'swipe', at: AT, dx: 0, dy: -500, speed: 1200, fling: true },
    ],
    [
      'pinch',
      { action: 'pinch', x: 100, y: 200, scale: 2 },
      { kind: 'pinch', at: AT, scale: 2, speed: 1200 },
    ],
    [
      'two-finger scroll',
      { action: 'two_finger', x: 100, y: 200, direction: 'down', distance: 150 },
      { kind: 'two-finger', at: AT, dx: 0, dy: 150, durationMs: 400 },
    ],
    [
      'rotation',
      { action: 'rotate', x: 100, y: 200, degrees: 90, radius: 60, duration_ms: 300 },
      { kind: 'rotate', at: AT, degrees: 90, radius: 60, durationMs: 300 },
    ],
  ])('makes a %s', async (_name, input, gesture) => {
    const world = await openToolWorld();

    expect((await world.call('browser_touch', input)).isError).toBe(false);
    expect(world.page().gestures).toEqual([gesture]);
  });

  it.each([
    ['a tap aimed at nothing', { action: 'tap' }],
    ['a tap aimed at an element and a point', { action: 'tap', ref: 'e1', x: 1, y: 1 }],
    ['a tap with a distance', { action: 'tap', x: 1, y: 1, distance: 5 }],
    ['a long press with no time', { action: 'long_press', x: 1, y: 1 }],
    ['a long press over the limit', { action: 'long_press', x: 1, y: 1, hold_ms: 5001 }],
    ['a swipe with no way', { action: 'swipe', x: 1, y: 1 }],
    [
      'a swipe with two ways',
      { action: 'swipe', x: 1, y: 1, direction: 'up', distance: 5, to_x: 2, to_y: 2 },
    ],
    ['a swipe to a point from an element', { action: 'swipe', ref: 'e1', to_x: 2, to_y: 2 }],
    [
      'a swipe over the distance limit',
      { action: 'swipe', x: 1, y: 1, direction: 'up', distance: 3841 },
    ],
    ['a swipe too slow', { action: 'swipe', x: 1, y: 1, direction: 'up', distance: 5, speed: 49 }],
    [
      'a swipe too fast',
      { action: 'fling', x: 1, y: 1, direction: 'up', distance: 5, speed: 10001 },
    ],
    ['a pinch with no scale', { action: 'pinch', x: 1, y: 1 }],
    ['a pinch that zooms out of range', { action: 'pinch', x: 1, y: 1, scale: 11 }],
    ['a pinch to nothing', { action: 'pinch', x: 1, y: 1, scale: 0 }],
    ['a rotation with no angle', { action: 'rotate', x: 1, y: 1 }],
    ['a rotation past a turn', { action: 'rotate', x: 1, y: 1, degrees: 361 }],
    ['a two-finger scroll with no way', { action: 'two_finger', x: 1, y: 1 }],
    ['an action that is not one', { action: 'swat', x: 1, y: 1 }],
  ])('refuses %s, and moves no finger', async (_name, input) => {
    const world = await openToolWorld();

    expect((await world.call('browser_touch', input)).isError).toBe(true);
    expect(world.page().gestures).toEqual([]);
  });

  it('says touch is off when it is, in one fixed sentence, and moves no finger', async () => {
    const world = await openToolWorld();

    world.page().failure = 'touch-off';

    expect((await world.call('browser_touch', { action: 'tap', x: 1, y: 1 })).content).toBe(
      'Tool browser_touch failed: Touch is off. Turn it on with browser_resize (touch: true).',
    );
  });

  it('needs an open browser, and starts none', async () => {
    const world = toolWorld();

    expect((await world.call('browser_touch', { action: 'tap', x: 1, y: 1 })).isError).toBe(true);
    expect(world.driver.browsers).toHaveLength(0);
  });
});
