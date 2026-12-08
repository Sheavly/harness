// This file runs as the entry of a worker thread, from source (Node strips the types) and built.
// Node resolves a worker's imports itself, so it imports no file of this package, only types
// (erased): everything it needs arrives in `workerData`.
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import sharp, { type Sharp } from 'sharp';
import type {
  ImageScaleFile,
  ImageScaleWorkerInput,
  ImageScaleWorkerOutput,
} from './image-scale.types.js';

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

async function make(input: ImageScaleWorkerInput): Promise<ImageScaleWorkerOutput> {
  const { bytes, mediaType, declared, plan, maxInputPixels, quality } = input;
  const options = { limitInputPixels: maxInputPixels, pages: 1, failOn: 'error' } as const;
  const info = await sharp(bytes, options).metadata();

  // A header that lies about its size is a file the plan was not made for.
  if (info.width !== declared.width || info.height !== declared.height) {
    return { status: 'unreadable' };
  }

  // The orientation is applied before the resize, so the plan's sizes are of the image as shown.
  const scaled = await sharp(bytes, options)
    .rotate()
    .resize({ width: plan.width, height: plan.height, fit: 'fill' })
    .toBuffer();

  if (plan.kind === 'scale') {
    return {
      status: 'ok',
      files: [await encoded({ pipeline: sharp(scaled), mediaType, quality })],
    };
  }

  const files: ImageScaleFile[] = [];

  for (const box of plan.boxes) {
    files.push(await encoded({ pipeline: sharp(scaled).extract(box), mediaType, quality }));
  }

  return { status: 'ok', files };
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
