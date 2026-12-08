// This file runs as the entry of a worker thread, from source (Node strips the types) and built.
// Node resolves a worker's imports itself, so it imports no file of this package, only types
// (erased): everything it needs arrives in `workerData`.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import sharp, { type Sharp } from 'sharp';
import type {
  ImagePlan,
  ImageScaleFile,
  ImageScaleWorkerInput,
  ImageScaleWorkerOutput,
} from './image-scale.types.js';

// One job per worker, so nothing is worth keeping between jobs: no operation cache (it holds up to
// 50 MB of pixels) and one libvips thread, so a worker is one core at most.
sharp.cache(false);
sharp.concurrency(1);

/**
 * `pipeline` written in the media type the image came in. `sharp` writes no metadata unless asked,
 * so the file's EXIF and profile are not carried into a tile.
 */
async function encoded(params: {
  pipeline: Sharp;
  mediaType: string;
  quality: number;
}): Promise<ImageScaleFile> {
  const { pipeline, mediaType, quality } = params;

  if (mediaType === 'image/jpeg') {
    return { bytes: new Uint8Array(await pipeline.jpeg({ quality }).toBuffer()), mediaType };
  }

  if (mediaType === 'image/webp') {
    return { bytes: new Uint8Array(await pipeline.webp({ quality }).toBuffer()), mediaType };
  }

  return { bytes: new Uint8Array(await pipeline.png().toBuffer()), mediaType };
}

/** The image as shown (orientation applied) at the size `plan` says, still to be encoded. */
function shown(params: { bytes: Uint8Array; plan: ImagePlan; maxInputPixels: number }): Sharp {
  const { bytes, plan, maxInputPixels } = params;

  return sharp(bytes, { limitInputPixels: maxInputPixels, pages: 1, failOn: 'error' })
    .rotate()
    .resize({ width: plan.width, height: plan.height, fit: 'fill' });
}

async function make(input: ImageScaleWorkerInput): Promise<ImageScaleWorkerOutput> {
  const { bytes, mediaType, declared, plans, firstTurnedOrientation, maxInputPixels, quality } =
    input;
  const info = await sharp(bytes, { limitInputPixels: maxInputPixels }).metadata();

  // A header that lies about its size is a file the plan was not made for.
  if (info.width !== declared.width || info.height !== declared.height) {
    return { status: 'unreadable' };
  }

  // EXIF orientations 5 to 8 show the image turned a quarter, which swaps its width and height: the
  // plan for the swapped sides is the one that matches the image once it is rotated upright.
  const turned = (info.orientation ?? 1) >= firstTurnedOrientation;
  const plan = turned ? plans.turned : plans.upright;

  if (plan.kind === 'scale') {
    const pipeline = shown({ bytes, plan, maxInputPixels });

    return { status: 'ok', files: [await encoded({ pipeline, mediaType, quality })], turned };
  }

  // The scaled page is held as raw pixels and cut, so each tile is encoded once from the pixels,
  // not from an image that was already compressed.
  const { data, info: raw } = await shown({ bytes, plan, maxInputPixels })
    .raw()
    .toBuffer({ resolveWithObject: true });
  const files: ImageScaleFile[] = [];

  for (const box of plan.boxes) {
    const tile = sharp(data, {
      raw: { width: raw.width, height: raw.height, channels: raw.channels },
    });

    files.push(await encoded({ pipeline: tile.extract(box), mediaType, quality }));
  }

  return { status: 'ok', files, turned };
}

async function main(input: ImageScaleWorkerInput): Promise<void> {
  let output: ImageScaleWorkerOutput;

  try {
    output = await make(input);
  } catch (caughtError) {
    // A non-Error is a bug in the worker: it ends the thread, and the pool reports a failure to retry.
    if (!(caughtError instanceof Error)) throw caughtError;

    // What `sharp` says of a file it cannot read (corrupt, truncated, past the pixel cap) is
    // nothing the parent shows: the file is refused with a fixed message.
    output = { status: 'unreadable' };
  }

  parentPort?.postMessage(output);
}

// Imported on the main thread (a test, a bundler, a tool reading exports) it does nothing.
if (!isMainThread && parentPort) await main(workerData as ImageScaleWorkerInput);
