/** The fitter's name: `<extension>.<name>`, as its manifest declares it. */
export const IMAGE_SCALE_FITTER_NAME = 'image-scale.sharp';

/** The media types it fits, each written back as it came (animated formats are not taken). */
export const IMAGE_SCALE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

/**
 * The most pixels `sharp` will decode (`limitInputPixels`) and the most the plan may make of an
 * image in all (the pixels of its tiles together), so a small file that declares a huge image, or a
 * very tall one, cannot fill the worker's memory: decoding holds about four bytes a pixel. The
 * input cap is the pixels of the largest square a model API takes (8000 by 8000), so a tall page of
 * 1280 by 30000 is well within it and a file that declares more is refused.
 */
export const IMAGE_SCALE_MAX_INPUT_PIXELS = 64_000_000;
export const IMAGE_SCALE_MAX_OUTPUT_PIXELS = 48_000_000;

/**
 * The first EXIF orientation that shows an image turned a quarter, which swaps its sides (5 to 8).
 * The worker file imports no constants, so the job hands this to it in `workerData`.
 */
export const IMAGE_SCALE_FIRST_TURNED_ORIENTATION = 5;

/**
 * Below this scale an image is cut into tiles instead of shrunk: a page scaled to a third of its
 * size is no longer readable, so it is cut along its long side, each tile with a little overlap
 * (`IMAGE_SCALE_TILE_OVERLAP_RATIO` of the tile, at least `IMAGE_SCALE_MIN_OVERLAP_PX`) so a line
 * of text cut by one edge is whole in the next.
 */
export const IMAGE_SCALE_LEGIBLE_SCALE = 0.5;
export const IMAGE_SCALE_TILE_OVERLAP_RATIO = 0.05;
export const IMAGE_SCALE_MIN_OVERLAP_PX = 16;

/**
 * The most tiles one image may become. The core refuses a fitter that returns more than it allows
 * (`MAX_FITTED_FILES`, 8, which is not public API), so a larger number here would only make the
 * core refuse the image after the work was done; a smaller one only makes a longer page shrink.
 */
export const IMAGE_SCALE_MAX_TILES = 8;

/** The quality a JPEG or WebP is written with. */
export const IMAGE_SCALE_QUALITY = 85;

/**
 * One fit is ended after `IMAGE_SCALE_DEADLINE_MS` (under the core's own `FIT_TIMEOUT_MS`), or what
 * is left of `IMAGE_SCALE_CALL_BUDGET_MS`. The worker's heap is limited; `sharp` allocates its
 * pixels natively, which the pixel caps above bound.
 */
export const IMAGE_SCALE_DEADLINE_MS = 20_000;
export const IMAGE_SCALE_CALL_BUDGET_MS = 25_000;
export const IMAGE_SCALE_WORKER_LIMITS = {
  maxOldGenerationSizeMb: 256,
  maxYoungGenerationSizeMb: 32,
  stackSizeMb: 4,
} as const;

/** The worker file beside the helper that starts it, with no suffix. */
export const IMAGE_SCALE_WORKER_FILE = './image-scale-worker.helper';
