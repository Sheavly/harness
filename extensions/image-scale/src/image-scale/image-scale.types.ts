import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';

/** What to do with an image: shrink it whole, or cut it along its long side into tiles. */
export type ImagePlan =
  | { kind: 'scale'; width: number; height: number }
  | {
      kind: 'tiles';
      /** The size of the whole image after it is scaled, before it is cut. */
      width: number;
      height: number;
      /** The tiles, in reading order, as boxes of the scaled image. */
      boxes: readonly { left: number; top: number; width: number; height: number }[];
    };

/**
 * What the worker is given. The parent read the header and made the plan; the worker decodes the
 * file once, checks it is the size the header declared, and does exactly what the plan says.
 */
export type ImageScaleWorkerInput = {
  bytes: Uint8Array;
  mediaType: string;
  /** The size the header declared: the worker refuses a file that decodes to another. */
  declared: { width: number; height: number };
  plan: ImagePlan;
  /** The most pixels `sharp` may decode. */
  maxInputPixels: number;
  quality: number;
};

/** One file the worker made: the encoded bytes, written in the media type it came in. */
export type ImageScaleFile = { bytes: Uint8Array; mediaType: string };

/** What the worker posts: the files, or a fixed failure that names nothing of the file. */
export type ImageScaleWorkerOutput =
  { status: 'ok'; files: ImageScaleFile[] } | { status: 'unreadable' };

/** What the extension is given: the process's one pool of workers, shared with other formats. */
export type ImageScaleOptions = { pool?: WorkerPool | undefined };
