import { describe, expect, it, vi } from 'vitest';
import type { AttachmentBytes, AttachmentFitter } from '@sheavly/core/attachment/attachment.types';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import type { FakeFormat } from '../../testing/images-fake.types.js';
import { pngDeclaring, realImage, sizeOf } from '../../testing/images.fake.js';
import { IMAGE_SCALE_MAX_TILES } from '../image-scale.constants.js';
import { imageScaleFitter } from '../image-scale-fitter.helper.js';

const MAX_SIDE = 2_000;
const track = useTrackedPools();

/** A fitter over a real pool, and the pool, so a test can watch what is asked of it. */
function fitterOver() {
  const pool = track(testWorkerPool());

  return { pool, fitter: imageScaleFitter({ pool }) };
}

/** What `fitter` makes of `file` at the limit, with a signal that never aborts unless given one. */
const fitOf = (fitter: AttachmentFitter, file: AttachmentBytes, signal?: AbortSignal) =>
  fitter.fit({ file, maxImageSide: MAX_SIDE, signal: signal ?? new AbortController().signal });

const asFile = async (params: {
  width: number;
  height: number;
  format?: FakeFormat;
  name?: string;
  orientation?: number;
}): Promise<AttachmentBytes> => ({
  bytes: await realImage(params),
  mediaType: `image/${params.format ?? 'png'}`,
  name: params.name ?? 'shot.png',
});

describe('the fitter: an image that shrinks to a readable size', () => {
  it('scales it whole, keeping its proportions, its name and its type', async () => {
    const { fitter } = fitterOver();
    const fitted = await fitOf(fitter, await asFile({ width: 3_000, height: 1_500 }));

    expect(fitted?.files).toHaveLength(1);
    expect(fitted?.files[0]).toMatchObject({ mediaType: 'image/png', name: 'shot.png' });
    expect(await sizeOf(fitted?.files[0]?.bytes ?? new Uint8Array())).toEqual({
      width: 2_000,
      height: 1_000,
    });
    expect(fitted?.account).toBe('scaled from 3000x1500 to 2000x1000');
  });

  it.each(['jpeg', 'webp'] as const)('writes a %s back in its own format', async (format) => {
    const { fitter } = fitterOver();
    const fitted = await fitOf(fitter, await asFile({ width: 3_000, height: 2_500, format }));

    expect(fitted?.files[0]?.mediaType).toBe(`image/${format}`);
    // The width is the long side, so it is the one that becomes the limit.
    expect(await sizeOf(fitted?.files[0]?.bytes ?? new Uint8Array())).toEqual({
      width: 2_000,
      height: 1_666,
    });
  });
});

describe('the fitter: an image its EXIF orientation shows turned a quarter', () => {
  const sizeOfFirst = async (fitted: Awaited<ReturnType<typeof fitOf>>) =>
    sizeOf(fitted?.files[0]?.bytes ?? new Uint8Array());

  it('is scaled as it is shown, not squashed into the size it is stored at', async () => {
    const { fitter } = fitterOver();
    // Stored 3000x1500 and shown 1500x3000: its long side is the height, so it becomes 1000x2000.
    const turned = await fitOf(
      fitter,
      await asFile({ width: 3_000, height: 1_500, format: 'jpeg', orientation: 6 }),
    );
    const upright = await fitOf(
      fitter,
      await asFile({ width: 3_000, height: 1_500, format: 'jpeg', orientation: 1 }),
    );

    expect(await sizeOfFirst(turned)).toEqual({ width: 1_000, height: 2_000 });
    expect(turned?.account).toBe('scaled from 1500x3000 to 1000x2000');
    expect(await sizeOfFirst(upright)).toEqual({ width: 2_000, height: 1_000 });
  });

  it.each([5, 6, 7, 8])('treats orientation %s as turned', async (value) => {
    const { fitter } = fitterOver();
    const fitted = await fitOf(
      fitter,
      await asFile({ width: 3_000, height: 1_500, format: 'jpeg', orientation: value }),
    );

    expect(await sizeOfFirst(fitted)).toEqual({ width: 1_000, height: 2_000 });
  });

  it('cuts a page that is stored sideways along the side it is shown tall', async () => {
    const { fitter } = fitterOver();
    // Stored 6000x1280, shown 1280x6000: tiles of the shown page, each 1280 wide and within the limit.
    const fitted = await fitOf(
      fitter,
      await asFile({ width: 6_000, height: 1_280, format: 'jpeg', orientation: 8 }),
    );
    const sizes = await Promise.all((fitted?.files ?? []).map((file) => sizeOf(file.bytes)));

    expect(sizes.length).toBeGreaterThan(2);
    expect(sizes.every(({ width, height }) => width === 1_280 && height <= MAX_SIDE)).toBe(true);
    expect(fitted?.account).toMatch(/^split into \d+ images from 1280x6000$/);
  });
});

describe('the fitter: the names of what it makes', () => {
  const longName = `${'a'.repeat(200)}.png`;

  it.each([
    ['a name with an extension', 'page.png', 'page-1.png'],
    ['a name with no extension', 'page', 'page-1.png'],
    ['a name that is only an extension', '.png', 'image-1.png'],
    ['no name at all', undefined, 'image-1.png'],
    ['a very long name, cut to a name the protocol takes', longName, `${'a'.repeat(80)}-1.png`],
  ])('numbers the tiles of %s', async (_, name, first) => {
    const { fitter } = fitterOver();
    const image = await asFile({ width: 1_280, height: 6_000 });
    const fitted = await fitOf(fitter, { ...image, name });

    expect(fitted?.files[0]?.name).toBe(first);
  });

  it('keeps the name of an image it only scales, and names one that has none by its type', async () => {
    const { fitter } = fitterOver();
    const image = await asFile({ width: 3_000, height: 1_500, format: 'jpeg', name: 'photo.jpeg' });
    const named = await fitOf(fitter, image);
    const unnamed = await fitOf(fitter, { ...image, name: undefined });

    expect(named?.files[0]?.name).toBe('photo.jpeg');
    expect(unnamed?.files[0]?.name).toBe('image.jpg');
  });
});

describe('the fitter: a page too long to shrink', () => {
  it('cuts it into numbered tiles, each within the limit, that overlap and cover the page', async () => {
    const { fitter } = fitterOver();
    const fitted = await fitOf(fitter, await asFile({ width: 1_280, height: 6_000 }));
    const sizes = await Promise.all((fitted?.files ?? []).map((file) => sizeOf(file.bytes)));

    expect(sizes.length).toBeGreaterThan(2);
    expect(sizes.length).toBeLessThanOrEqual(IMAGE_SCALE_MAX_TILES);
    expect(fitted?.files.map((file) => file.name)).toEqual(
      sizes.map((_, index) => `shot-${index + 1}.png`),
    );
    expect(sizes.every(({ width, height }) => width === 1_280 && height <= MAX_SIDE)).toBe(true);
    // The tiles overlap by 5% (100 px), so together they are more than the page's height.
    expect(sizes.reduce((sum, { height }) => sum + height, 0)).toBeGreaterThan(6_000);
    expect(fitted?.account).toMatch(/^split into \d+ images from 1280x6000$/);
  });

  it('makes the page of the original report from a screenshot of 1280x30058 readable in at most eight tiles', async () => {
    const { fitter } = fitterOver();
    const fitted = await fitOf(fitter, await asFile({ width: 1_280, height: 30_058 }));
    const sizes = await Promise.all((fitted?.files ?? []).map((file) => sizeOf(file.bytes)));

    expect(sizes.length).toBeLessThanOrEqual(IMAGE_SCALE_MAX_TILES);
    // Scaled down only as far as eight tiles need: still much wider than a scaled-to-fit page.
    expect(sizes[0]?.width).toBeGreaterThan(400);
    expect(sizes.every(({ height }) => height <= MAX_SIDE)).toBe(true);
  });
});

describe('the fitter: what it will not do', () => {
  it('leaves an image within the limit alone, without a worker', async () => {
    const { fitter, pool } = fitterOver();
    const run = vi.spyOn(pool, 'run');

    expect(await fitOf(fitter, await asFile({ width: 800, height: 600 }))).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses bytes that are not an image of the media type they claim, without a worker', async () => {
    const { fitter, pool } = fitterOver();
    const run = vi.spyOn(pool, 'run');
    const png = await asFile({ width: 3_000, height: 1_500 });

    expect(await fitOf(fitter, { ...png, mediaType: 'image/jpeg' })).toBeUndefined();
    expect(
      await fitOf(fitter, { bytes: new TextEncoder().encode('<svg/>'), mediaType: 'image/png' }),
    ).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses an image that declares more pixels than may be decoded, without a worker', async () => {
    const { fitter, pool } = fitterOver();
    const run = vi.spyOn(pool, 'run');
    const small = await realImage({ width: 8, height: 8 });
    const huge = pngDeclaring({ bytes: small, width: 60_000, height: 60_000 });

    expect(await fitOf(fitter, { bytes: huge, mediaType: 'image/png' })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });

  it('refuses a file whose header lies about its size: the worker finds another size and posts nothing', async () => {
    const { fitter, pool } = fitterOver();
    const real = await realImage({ width: 400, height: 300 });
    const lying = pngDeclaring({ bytes: real, width: 3_000, height: 1_500 });

    expect(await fitOf(fitter, { bytes: lying, mediaType: 'image/png' })).toBeUndefined();
    expect(pool.liveWorkers).toBe(0);
  });

  it('refuses a file that is cut off after its header', async () => {
    const { fitter } = fitterOver();
    const whole = await asFile({ width: 3_000, height: 1_500 });
    const cut = { ...whole, bytes: whole.bytes.slice(0, 64) };

    expect(await fitOf(fitter, cut)).toBeUndefined();
  });

  it('refuses what a failing worker leaves, and a worker that posts nonsense', async () => {
    const { fitter, pool } = fitterOver();
    const file = await asFile({ width: 3_000, height: 1_500 });
    const run = vi.spyOn(pool, 'run');

    run.mockResolvedValueOnce({ status: 'failed' });
    run.mockResolvedValueOnce({ status: 'timeout' });
    run.mockResolvedValueOnce({ status: 'unreadable' });

    expect(await fitOf(fitter, file)).toBeUndefined();
    expect(await fitOf(fitter, file)).toBeUndefined();
    expect(await fitOf(fitter, file)).toBeUndefined();
  });

  it('is stopped by an abort, with no worker left behind', async () => {
    const { fitter, pool } = fitterOver();
    const file = await asFile({ width: 3_000, height: 1_500 });
    const controller = new AbortController();
    const pending = fitOf(fitter, file, controller.signal);

    controller.abort(new Error('the request went away'));
    await expect(pending).rejects.toThrow('the request went away');
    expect(pool.liveWorkers).toBe(0);
  });
});
