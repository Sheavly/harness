import {
  IMAGE_SCALE_LEGIBLE_SCALE,
  IMAGE_SCALE_MIN_OVERLAP_PX,
  IMAGE_SCALE_TILE_OVERLAP_RATIO,
} from './image-scale.constants.js';
import type { ImagePlan } from './image-scale.types.js';

/** `value` scaled by `factor`, never below one pixel. */
function scaled(params: { value: number; factor: number }): number {
  return Math.max(1, Math.floor(params.value * params.factor));
}

/** The factor that brings `width` by `height` to at most `maxPixels`, or 1 when it already is. */
function pixelFactor(params: { width: number; height: number; maxPixels: number }): number {
  const { width, height, maxPixels } = params;

  return Math.min(1, Math.sqrt(maxPixels / (width * height)));
}

/** The tiles that cover `length` pixels of the long axis, each `side` long with `overlap` shared. */
function tileStarts(params: { length: number; side: number; overlap: number }): number[] {
  const { length, side, overlap } = params;
  const step = side - overlap;
  const count = Math.ceil((length - overlap) / step);

  // The last tile ends at the edge of the image, so no pixel is left out.
  return Array.from({ length: count }, (_, index) => Math.min(index * step, length - side));
}

/**
 * What to do with an image `width` by `height` so that no side is longer than `maxSide`, or
 * `undefined` when none is. A page that shrinks to at least `IMAGE_SCALE_LEGIBLE_SCALE` of its size
 * is scaled; a longer one is cut along its long axis into at most `maxTiles` tiles (scaled down
 * first when even that is not enough, or when its short side is past `maxSide`), each tile
 * overlapping the next a little. The whole scaled image is held to `maxPixels`, so the plan never
 * asks the worker for more memory than that.
 */
export function planImage(params: {
  width: number;
  height: number;
  maxSide: number;
  maxTiles: number;
  maxPixels: number;
}): ImagePlan | undefined {
  const { width, height, maxSide, maxTiles, maxPixels } = params;
  const long = Math.max(width, height);
  const short = Math.min(width, height);

  if (long <= maxSide || short < 1 || maxSide < 2) return undefined;

  const shrinkToFit = maxSide / long;
  const capped = pixelFactor({ width, height, maxPixels });

  if (shrinkToFit >= IMAGE_SCALE_LEGIBLE_SCALE) {
    const factor = Math.min(shrinkToFit, capped);

    return {
      kind: 'scale',
      width: scaled({ value: width, factor }),
      height: scaled({ value: height, factor }),
    };
  }

  const overlap = Math.max(
    IMAGE_SCALE_MIN_OVERLAP_PX,
    Math.ceil(maxSide * IMAGE_SCALE_TILE_OVERLAP_RATIO),
  );
  const capacity = maxTiles * (maxSide - overlap) + overlap;
  const factor = Math.min(1, maxSide / short, capacity / long, capped);
  const scaledWidth = scaled({ value: width, factor });
  const scaledHeight = scaled({ value: height, factor });
  const horizontal = width >= height;
  const length = horizontal ? scaledWidth : scaledHeight;

  // Scaling alone can bring a very large image within one tile, when the caps ask for it.
  if (length <= maxSide) return { kind: 'scale', width: scaledWidth, height: scaledHeight };

  const boxes = tileStarts({ length, side: maxSide, overlap }).map((start) =>
    horizontal
      ? { left: start, top: 0, width: maxSide, height: scaledHeight }
      : { left: 0, top: start, width: scaledWidth, height: maxSide },
  );

  return { kind: 'tiles', width: scaledWidth, height: scaledHeight, boxes };
}
