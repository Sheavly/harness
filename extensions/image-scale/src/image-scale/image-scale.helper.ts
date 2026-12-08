import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { WORKER_POOL_DEFAULTS } from '@sheavly/worker-pool/worker-pool/worker-pool.constants';
import { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';
import type { ImageScaleOptions } from './image-scale.types.js';
import { imageScaleFitter } from './image-scale-fitter.helper.js';

// src/image-scale/ and dist/image-scale/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * The attachment fitter that scales an image past what the model in use takes, or cuts a very tall
 * one into tiles, for any run; it needs no service, tool or setting. Given the app's one `pool`
 * (shared with the readers of other formats, so the workers that handle hostile files are at most
 * the pool's) it leaves closing it to the app. Given none it makes its own and stops it when the
 * run ends: right for a test or an app with one run, wrong for a server with many.
 */
export function createImageScaleExtension(options: ImageScaleOptions = {}): Extension {
  const shared = options.pool;
  const pool = shared ?? new WorkerPool({ ...WORKER_POOL_DEFAULTS });

  return defineExtension({
    manifest,
    activate: () => ({ attachmentFitters: [imageScaleFitter({ pool })] }),
    deactivate: () => (shared ? undefined : pool.close()),
  });
}
