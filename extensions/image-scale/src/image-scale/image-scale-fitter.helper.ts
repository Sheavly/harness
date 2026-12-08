import type { AttachmentBytes, AttachmentFitter } from '@sheavly/core/attachment/attachment.types';
import { readImageHeader } from '@sheavly/core/attachment/inspect-image.utils';
import type { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import { workerFileUrl } from '@sheavly/worker-pool/worker-pool/worker-url.utils';
import {
  IMAGE_SCALE_FITTER_NAME,
  IMAGE_SCALE_MAX_INPUT_PIXELS,
  IMAGE_SCALE_MAX_OUTPUT_PIXELS,
  IMAGE_SCALE_MAX_TILES,
  IMAGE_SCALE_MEDIA_TYPES,
  IMAGE_SCALE_WORKER_FILE,
} from './image-scale.constants.js';
import type { ImagePlan, ImagePlans } from './image-scale.types.js';
import { imageScaleJobFor } from './image-scale-job.utils.js';
import { planImage } from './image-scale-plan.utils.js';

/** The extension a file in `mediaType` is written with. */
function extensionOf(mediaType: string): string {
  return mediaType.slice('image/'.length).replace('jpeg', 'jpg');
}

/**
 * The name of tile `number` of `file`: its own name with the number before the extension, cut so
 * a long name still fits a name the protocol takes. A scaled image keeps its name.
 */
function nameOf(params: { file: AttachmentBytes; number: number; tiles: boolean }): string {
  const { file, number, tiles } = params;

  if (!tiles && file.name !== undefined) return file.name;

  // Cut by code points, so a long name never ends in half a character, and never empty.
  const stem = Array.from((file.name ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, ''))
    .slice(0, 80)
    .join('');

  return `${stem || 'image'}${tiles ? `-${number}` : ''}.${extensionOf(file.mediaType)}`;
}

/**
 * The plans for the image as stored and for it turned a quarter (the sides swapped), or `undefined`
 * when it needs none. Both are made because only decoding shows the EXIF orientation.
 */
function plansFor(params: {
  header: { width: number; height: number };
  maxSide: number;
}): ImagePlans | undefined {
  const { header, maxSide } = params;
  const limits = {
    maxSide,
    maxTiles: IMAGE_SCALE_MAX_TILES,
    maxPixels: IMAGE_SCALE_MAX_OUTPUT_PIXELS,
  };
  const upright = planImage({ width: header.width, height: header.height, ...limits });
  const turned = planImage({ width: header.height, height: header.width, ...limits });

  return upright && turned ? { upright, turned } : undefined;
}

/** What was done, as the one line a client may show beside the file. */
function accountOf(params: {
  plan: ImagePlan;
  from: { width: number; height: number };
  count: number;
}): string {
  const { plan, from, count } = params;
  const was = `${from.width}x${from.height}`;

  if (plan.kind === 'scale') return `scaled from ${was} to ${plan.width}x${plan.height}`;

  const scaled = plan.width === from.width ? '' : `, scaled to ${plan.width}x${plan.height}`;

  return `split into ${count} images from ${was}${scaled}`;
}

/**
 * The fitter for PNG, JPEG and WebP: it reads the header, plans what to do (`planImage`), and has
 * a worker of the process's one `pool` do it, so the decoder runs off the event loop, with a heap
 * limit and a deadline. It decodes nothing itself. It answers `undefined` (the core refuses the
 * image, saying what the sender can do) for what it cannot do: a header it cannot read or that
 * names another type, an image past the pixels it may decode, or a worker that fails or is cut
 * off. A busy pool or an abort rejects, as the pool does.
 */
export function imageScaleFitter(params: { pool: WorkerPool }): AttachmentFitter {
  const { pool } = params;
  const workerUrl = workerFileUrl({ from: import.meta.url, file: IMAGE_SCALE_WORKER_FILE });

  return {
    name: IMAGE_SCALE_FITTER_NAME,
    mediaTypes: [...IMAGE_SCALE_MEDIA_TYPES],
    fit: async ({ file, maxImageSide, signal }) => {
      const header = readImageHeader(file.bytes);

      if (header?.mediaType !== file.mediaType) return undefined;

      if (header.width * header.height > IMAGE_SCALE_MAX_INPUT_PIXELS) return undefined;

      const plans = plansFor({ header, maxSide: maxImageSide });

      if (!plans) return undefined;

      const job = imageScaleJobFor({
        bytes: file.bytes,
        mediaType: file.mediaType,
        declared: { width: header.width, height: header.height },
        plans,
        workerUrl,
      });
      const output = await pool.run({ job, signal });

      if (output.status !== 'ok' || !('files' in output)) return undefined;

      // The worker read the file's orientation, which only decoding shows: it says which plan it did.
      const plan = output.turned ? plans.turned : plans.upright;
      const from = output.turned
        ? { width: header.height, height: header.width }
        : { width: header.width, height: header.height };
      const tiles = plan.kind === 'tiles';

      return {
        files: output.files.map((made, index) => ({
          bytes: made.bytes,
          mediaType: made.mediaType,
          name: nameOf({ file, number: index + 1, tiles }),
        })),
        account: accountOf({ plan, from, count: output.files.length }),
      };
    },
  };
}
