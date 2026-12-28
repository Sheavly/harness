import { describe, expect, it } from 'vitest';
import { openToolWorld } from '../../testing/tool-world.fake.js';

const ONCE = { button: 'left', clicks: 1, holdMs: 0, shift: false };

describe('browser_click', () => {
  it.each([
    ['a right click', { ref: 'e2', button: 'right' }, { ...ONCE, button: 'right' }],
    ['a middle click', { ref: 'e2', button: 'middle' }, { ...ONCE, button: 'middle' }],
    ['a double click', { ref: 'e2', clicks: 2 }, { ...ONCE, clicks: 2 }],
    ['a triple click', { ref: 'e2', clicks: 3 }, { ...ONCE, clicks: 3 }],
    ['a long press', { ref: 'e2', hold_ms: 1500 }, { ...ONCE, holdMs: 1500 }],
    ['a click with Shift', { ref: 'e2', shift: true }, { ...ONCE, shift: true }],
  ])('makes %s on an element', async (_name, input, options) => {
    const world = await openToolWorld();

    expect((await world.call('browser_click', input)).isError).toBe(false);
    expect(world.page().clicked).toEqual([{ target: { kind: 'element', ref: 'e2' }, options }]);
  });

  it('clicks a point of the page area', async () => {
    const world = await openToolWorld();

    await world.call('browser_click', { x: 640, y: 360, clicks: 2 });

    expect(world.page().clicked).toEqual([
      { target: { kind: 'point', x: 640, y: 360 }, options: { ...ONCE, clicks: 2 } },
    ]);
  });

  it.each([
    ['an element and a point', { ref: 'e1', x: 1, y: 2 }],
    ['nothing', {}],
    ['half a point', { x: 1 }],
    ['a button that is not one', { ref: 'e1', button: 'back' }],
    ['four clicks', { ref: 'e1', clicks: 4 }],
    ['no click', { ref: 'e1', clicks: 0 }],
    ['a hold over the limit', { ref: 'e1', hold_ms: 5001 }],
    ['a negative hold', { ref: 'e1', hold_ms: -1 }],
    ['a point off the largest page area', { x: 3841, y: 1 }],
  ])('refuses %s, and clicks nothing', async (_name, input) => {
    const world = await openToolWorld();

    expect((await world.call('browser_click', input)).isError).toBe(true);
    expect(world.page().clicked).toEqual([]);
  });

  // The core drops a field a tool does not name before the tool sees it, so a modifier that opens
  // tabs or saves links is not refused: what matters is that none of them can reach the page.
  it.each([
    ['modifiers', { modifiers: ['Control'] }],
    ['control', { control: true }],
    ['meta', { meta: true }],
    ['alt', { alt: true }],
  ])('passes no %s to the page: the click made is a plain one', async (_name, extra) => {
    const world = await openToolWorld();

    await world.call('browser_click', { ref: 'e1', ...extra });

    expect(world.page().clicked).toEqual([
      { target: { kind: 'element', ref: 'e1' }, options: ONCE },
    ]);
  });
});

describe('browser_resize with a device', () => {
  const phone = { width: 390, height: 844, touch: true, mobile: true, deviceScaleFactor: 3 };

  it('sets a preset, which the other fields change', async () => {
    const world = await openToolWorld();

    await world.call('browser_resize', { preset: 'phone' });
    await world.call('browser_resize', { preset: 'phone', touch: false, device_scale_factor: 2 });
    await world.call('browser_resize', { preset: 'tablet', width: 700 });
    await world.call('browser_resize', { preset: 'desktop' });

    expect(world.page().resized).toEqual([
      phone,
      { ...phone, touch: false, deviceScaleFactor: 2 },
      { width: 700, height: 1180, touch: true, mobile: true, deviceScaleFactor: 2 },
      { width: 1280, height: 800, touch: false, mobile: false, deviceScaleFactor: 1 },
    ]);
  });

  it('turns touch, a phone layout and a sharper screen on for a size of its own', async () => {
    const world = await openToolWorld();
    const result = await world.call('browser_resize', {
      width: 600,
      height: 900,
      touch: true,
      mobile: true,
      device_scale_factor: 4,
    });

    expect(result.content).toContain('The page area is now 600 by 900 pixels, touch on.');
    expect(world.page().resized).toEqual([
      { width: 600, height: 900, touch: true, mobile: true, deviceScaleFactor: 4 },
    ]);
  });

  it.each([
    ['a scale below 1', { preset: 'phone', device_scale_factor: 0.5 }],
    ['a scale above 4', { preset: 'phone', device_scale_factor: 4.5 }],
    ['a preset that is not one', { preset: 'watch' }],
    ['a width of its own and no height', { width: 800 }],
    ['nothing', {}],
    ['a touch that is not a boolean', { preset: 'phone', touch: 'yes' }],
  ])('refuses %s, and sets nothing', async (_name, input) => {
    const world = await openToolWorld();

    expect((await world.call('browser_resize', input)).isError).toBe(true);
    expect(world.page().resized).toEqual([]);
  });
});
