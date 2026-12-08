import { describe, expect, it } from 'vitest';
import { planImage } from '../image-scale-plan.utils.js';

const LIMITS = { maxSide: 2_000, maxTiles: 8, maxPixels: 48_000_000 };
const plan = (width: number, height: number, change: Partial<typeof LIMITS> = {}) =>
  planImage({ width, height, ...LIMITS, ...change });

describe('planImage: an image within the limit', () => {
  it('needs nothing', () => {
    expect(plan(2_000, 1_500)).toBeUndefined();
    expect(plan(100, 100)).toBeUndefined();
  });
});

describe('planImage: an image that shrinks to a readable size', () => {
  it('is scaled whole, keeping its proportions, so its long side is the limit', () => {
    expect(plan(3_000, 1_500)).toEqual({ kind: 'scale', width: 2_000, height: 1_000 });
    expect(plan(1_500, 3_800)).toEqual({ kind: 'scale', width: 789, height: 2_000 });
  });
});

describe('planImage: a page too long to shrink', () => {
  it('is cut along its long side into tiles that cover it all, each overlapping the next', () => {
    const planned = plan(1_280, 30_058, { maxTiles: 20 });

    expect(planned?.kind).toBe('tiles');

    if (planned?.kind !== 'tiles') return;

    // Not scaled: the short side is within the limit.
    expect(planned.width).toBe(1_280);
    expect(planned.height).toBe(30_058);
    expect(planned.boxes[0]).toEqual({ left: 0, top: 0, width: 1_280, height: 2_000 });
    expect(planned.boxes.at(-1)?.top).toBe(30_058 - 2_000);

    for (const [index, box] of planned.boxes.entries()) {
      expect(box.height).toBe(2_000);

      const next = planned.boxes[index + 1];

      // Every row is in a tile, and a tile starts before the previous one ends.
      if (next) expect(next.top).toBeLessThan(box.top + box.height);
      if (next) expect(next.top).toBeGreaterThan(box.top);
    }
  });

  it('is cut along its width when it is wide', () => {
    const planned = plan(30_000, 1_000, { maxTiles: 20 });

    expect(planned?.kind === 'tiles' && planned.boxes[0]).toEqual({
      left: 0,
      top: 0,
      width: 2_000,
      height: 1_000,
    });
  });

  it('never makes more tiles than it may, scaling the page down first when it must', () => {
    const planned = plan(1_280, 30_058, { maxTiles: 8 });

    expect(planned?.kind).toBe('tiles');

    if (planned?.kind !== 'tiles') return;

    expect(planned.boxes.length).toBeLessThanOrEqual(8);
    expect(planned.height).toBeLessThan(30_058);
    expect(planned.boxes.at(-1)).toMatchObject({ top: planned.height - 2_000 });
  });

  it('scales the short side down first when it is past the limit too', () => {
    const planned = plan(6_000, 40_000, { maxTiles: 20 });

    expect(planned?.kind === 'tiles' && planned.width).toBeLessThanOrEqual(2_000);
  });
});

describe('planImage: the cap on pixels', () => {
  it('holds the plan to the pixels it may make, whatever the file declares', () => {
    const planned = plan(20_000, 20_000, { maxPixels: 4_000_000 });

    expect(planned).toBeDefined();

    if (!planned) return;

    expect(planned.width * planned.height).toBeLessThanOrEqual(4_000_000);
  });

  it('refuses a size it cannot plan: no pixels, or a limit too small to tile', () => {
    expect(plan(0, 5_000)).toBeUndefined();
    expect(plan(5_000, 5_000, { maxSide: 1 })).toBeUndefined();
  });
});
