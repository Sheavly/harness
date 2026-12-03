import type { ReplayOptions } from '../replay.types.js';
import { replayStored } from '../replay.helper.js';

/**
 * Test-only: what `npm run replay` writes for `folder` with `options` (the target is the folder, and
 * nothing else is asked for unless `options` says): its output, what it says on stderr, and how
 * many times it waited for the output to drain.
 */
export async function runReplay(params: {
  folder: string;
  options?: Partial<ReplayOptions>;
  /** Whether the reader of the output has left; by default it has not. */
  gone?: () => boolean;
}): Promise<{ out: string; warned: string; drains: number }> {
  const { folder } = params;
  let out = '';
  let warned = '';
  let drains = 0;
  const options: ReplayOptions = { target: folder, json: false, summary: false, ...params.options };

  await replayStored({
    options,
    folder,
    write: (text) => void (out += text),
    warn: (text) => void (warned += text),
    drained: () => {
      drains += 1;

      return Promise.resolve();
    },
    gone: params.gone ?? (() => false),
  });

  return { out, warned, drains };
}
