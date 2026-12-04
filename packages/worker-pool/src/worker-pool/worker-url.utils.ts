import { BUILT_SUFFIX, SOURCE_SUFFIX } from './worker-pool.constants.js';

/**
 * The worker file `file` (a path with no suffix, like `./pdf-extract-worker.helper`) beside the
 * module whose `import.meta.url` is `from`: the `.ts` source when that module runs from source
 * (Vitest, `tsx`; Node strips the types), else the built `.js`.
 */
export function workerFileUrl(params: { from: string; file: string }): URL {
  const { from, file } = params;
  const suffix = from.endsWith(SOURCE_SUFFIX) ? SOURCE_SUFFIX : BUILT_SUFFIX;

  return new URL(`${file}${suffix}`, from);
}
