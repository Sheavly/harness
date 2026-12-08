import type { PoolFailure } from '@sheavly/worker-pool/worker-pool/worker-pool.types';
import type { ImageScaleFile, ImageScaleWorkerOutput } from './image-scale.types.js';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** `files` as a list of encoded images, at most `maxFiles` of them, each in `mediaType` and not empty. */
function filesWithin(params: {
  files: unknown;
  mediaType: string;
  maxFiles: number;
}): ImageScaleFile[] | undefined {
  const { files, mediaType, maxFiles } = params;

  if (!Array.isArray(files) || files.length === 0 || files.length > maxFiles) return undefined;

  const checked: ImageScaleFile[] = [];

  for (const file of files as unknown[]) {
    if (!isRecord(file) || file.mediaType !== mediaType) return undefined;

    if (!(file.bytes instanceof Uint8Array) || file.bytes.byteLength === 0) return undefined;

    checked.push({ bytes: file.bytes, mediaType });
  }

  return checked;
}

/**
 * What the worker posted, checked once at the boundary: a worker runs a native decoder over hostile
 * bytes, so what it says is data to check, not a trusted value. Its own verdict (`unreadable`) is
 * taken as it is. Anything else that is not a well-formed answer (no files, more than the plan
 * made, a file in another media type, empty bytes) is a `failed` worker, which is no verdict on the
 * file. The sizes of the files are checked by the core, which reads their headers.
 */
export function parseWorkerOutput(params: {
  value: unknown;
  mediaType: string;
  maxFiles: number;
}): ImageScaleWorkerOutput | PoolFailure {
  const { value, mediaType, maxFiles } = params;

  if (!isRecord(value)) return { status: 'failed' };

  if (value.status === 'unreadable') return { status: 'unreadable' };

  const files = filesWithin({ files: value.files, mediaType, maxFiles });

  const { turned } = value;

  return value.status === 'ok' && files && typeof turned === 'boolean'
    ? { status: 'ok', files, turned }
    : { status: 'failed' };
}
