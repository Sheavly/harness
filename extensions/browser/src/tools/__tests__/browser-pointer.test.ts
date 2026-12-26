import { describe, expect, it } from 'vitest';
import { openToolWorld, toolWorld } from '../../testing/tool-world.fake.js';

describe('browser_pointer', () => {
  it('hovers over an element, or over a point', async () => {
    const world = await openToolWorld();

    expect((await world.call('browser_pointer', { action: 'hover', ref: 'e2' })).content).toContain(
      'Hovered.',
    );
    await world.call('browser_pointer', { action: 'hover', x: 10, y: 20 });

    expect(world.page().hovered).toEqual([
      { kind: 'element', ref: 'e2' },
      { kind: 'point', x: 10, y: 20 },
    ]);
  });

  it('scrolls by a direction, 600 pixels when none is given, or to an element', async () => {
    const world = await openToolWorld();

    await world.call('browser_pointer', { action: 'scroll', direction: 'down' });
    await world.call('browser_pointer', { action: 'scroll', direction: 'left', pixels: 250 });
    await world.call('browser_pointer', { action: 'scroll', ref: 'e2' });

    expect(world.page().scrolled).toEqual([
      { kind: 'direction', direction: 'down', pixels: 600 },
      { kind: 'direction', direction: 'left', pixels: 250 },
      { kind: 'element', ref: 'e2' },
    ]);
  });

  it('turns the wheel over a point or the middle, drags by element, point or offset, and makes a path', async () => {
    const world = await openToolWorld();

    await world.call('browser_pointer', { action: 'wheel', dx: 0, dy: 300 });
    await world.call('browser_pointer', { action: 'wheel', x: 5, y: 6, dx: -40 });
    await world.call('browser_pointer', { action: 'drag', ref: 'e1', to_ref: 'e2' });
    await world.call('browser_pointer', { action: 'drag', x: 1, y: 2, to_x: 30, to_y: 40 });
    await world.call('browser_pointer', { action: 'drag', ref: 'e1', dx: 40 });
    await world.call('browser_pointer', {
      action: 'path',
      points: [
        { x: 1, y: 1 },
        { x: 50, y: 60 },
      ],
    });

    expect(world.page().wheeled).toEqual([
      { at: null, dx: 0, dy: 300 },
      { at: { x: 5, y: 6 }, dx: -40, dy: 0 },
    ]);
    expect(world.page().dragged).toEqual([
      { from: { kind: 'element', ref: 'e1' }, to: { kind: 'element', ref: 'e2' } },
      { from: { kind: 'point', x: 1, y: 2 }, to: { kind: 'point', x: 30, y: 40 } },
      { from: { kind: 'element', ref: 'e1' }, to: { kind: 'offset', dx: 40, dy: 0 } },
    ]);
    expect(world.page().paths).toEqual([
      [
        { x: 1, y: 1 },
        { x: 50, y: 60 },
      ],
    ]);
  });

  it.each([
    ['a hover aimed at an element and a point', { action: 'hover', ref: 'e1', x: 1, y: 2 }],
    ['a hover aimed at nothing', { action: 'hover' }],
    ['a hover aimed at half a point', { action: 'hover', x: 1 }],
    ['a hover that scrolls', { action: 'hover', ref: 'e1', direction: 'up' }],
    [
      'a scroll aimed at both a direction and an element',
      { action: 'scroll', direction: 'up', ref: 'e2' },
    ],
    ['a scroll aimed at nothing', { action: 'scroll' }],
    ['a scroll by pixels alone', { action: 'scroll', pixels: 10 }],
    ['a wheel that turns nothing', { action: 'wheel' }],
    ['a wheel over half a point', { action: 'wheel', x: 4, dy: 5 }],
    ['a drag that ends nowhere', { action: 'drag', ref: 'e1' }],
    ['a drag that ends in two ways', { action: 'drag', ref: 'e1', to_ref: 'e2', dx: 4 }],
    ['a drag that ends at half a point', { action: 'drag', ref: 'e1', to_x: 4 }],
    ['a path with no points', { action: 'path' }],
    ['a path with one point', { action: 'path', points: [{ x: 1, y: 1 }] }],
    [
      'a path that takes a reference too',
      {
        action: 'path',
        ref: 'e1',
        points: [
          { x: 1, y: 1 },
          { x: 2, y: 2 },
        ],
      },
    ],
    ['a reference that names more than an element', { action: 'hover', ref: "e1'] > *" }],
    ['an action that is not one', { action: 'teleport' }],
    ['a pixel count over the limit', { action: 'scroll', direction: 'down', pixels: 5001 }],
    ['a wheel turn over the limit', { action: 'wheel', dy: 5001 }],
    ['a coordinate off the largest page area', { action: 'hover', x: 3841, y: 0 }],
    ['a negative coordinate', { action: 'hover', x: -1, y: 0 }],
    ['a point that is not whole', { action: 'hover', x: 1.5, y: 0 }],
    [
      'a path of more than 50 points',
      { action: 'path', points: Array.from({ length: 51 }, (_v, i) => ({ x: i, y: i })) },
    ],
  ])('refuses %s, and does nothing', async (_name, input) => {
    const world = await openToolWorld();
    const page = world.page();

    expect((await world.call('browser_pointer', input)).isError).toBe(true);
    expect([page.hovered, page.scrolled, page.wheeled, page.dragged, page.paths].flat()).toEqual(
      [],
    );
  });

  it('needs an open browser, and starts none', async () => {
    const world = toolWorld();

    expect((await world.call('browser_pointer', { action: 'hover', ref: 'e1' })).isError).toBe(
      true,
    );
    expect(world.driver.browsers).toHaveLength(0);
  });
});
