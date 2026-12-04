import type { Write } from '../render/render.types.js';
import { listChannelFiles } from './channel-files.helper.js';
import { refuseSession } from './channel-select.utils.js';
import { describeChannelsSummary } from './channels-summary-text.utils.js';
import { summarizeChannels, summarizeRunLog } from './channels-summary.helper.js';
import { legacyOptionsOf } from './legacy-stream/legacy-options.utils.js';
import { replayLegacyStream } from './legacy-stream/legacy-stream.helper.js';
import { replayChannels } from './replay-channels.helper.js';
import { replayRunLog } from './replay-run-log.helper.js';
import type { ReplayOptions } from './replay.types.js';
import { findRunLog } from './run-log.helper.js';

/**
 * Replays what `folder` stores: a conversation's channels (`channels/`), a workbook run's log of
 * channels (`channels.jsonl`), or, for a conversation stored before channels (no channels yet) or
 * a run saved before them, its old stream. A folder with channels is always read as channels,
 * whatever else it holds (the stream is still written beside them), and a run's log is read before
 * its old stream. Output goes to `write`, what is wrong with the files to `warn`; `drained` waits
 * for a slow reader of `write` and `gone` says the reader left, which stops a channel replay at
 * its next entry (the old stream is read whole and ignores it). Never writes a file, never
 * migrates, and makes no network or model call.
 */
export async function replayStored(params: {
  options: ReplayOptions;
  write: Write;
  warn: Write;
  drained: () => Promise<void>;
  gone: () => boolean;
  folder: string;
}): Promise<void> {
  const { options, write, warn, drained, gone, folder } = params;
  const files = await listChannelFiles(folder);
  const runLog = files.length === 0 ? await findRunLog(folder) : undefined;

  if ((files.length > 0 || runLog !== undefined) && options.summary) {
    refuseSession(options);

    const summary =
      runLog === undefined
        ? await summarizeChannels({ folder, files })
        : await summarizeRunLog({ folder, file: runLog });

    write(
      options.json ? `${JSON.stringify(summary, null, 2)}\n` : describeChannelsSummary(summary),
    );

    return;
  }

  if (files.length > 0) {
    await replayChannels({ options, files, write, warn, drained, gone });

    return;
  }

  if (runLog !== undefined) {
    await replayRunLog({ options, file: runLog, write, warn, drained, gone });

    return;
  }

  await replayLegacyStream({ options: legacyOptionsOf(options), write, warn, folder });
}
