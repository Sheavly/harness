import type { Write } from '../render/render.types.js';
import { listChannelFiles } from './channel-files.helper.js';
import { refuseSession } from './channel-select.utils.js';
import { describeChannelsSummary } from './channels-summary-text.utils.js';
import { summarizeChannels } from './channels-summary.helper.js';
import { legacyOptionsOf } from './legacy-stream/legacy-options.utils.js';
import { replayLegacyStream } from './legacy-stream/legacy-stream.helper.js';
import { replayChannels } from './replay-channels.helper.js';
import type { ReplayOptions } from './replay.types.js';

/**
 * Replays what `folder` stores: a conversation's channels (`channels/`), or, for a conversation
 * stored before channels (no channels yet) or a workbook run, its old stream. A folder with
 * channels is always read as channels, whatever else it holds (the stream is still written beside
 * them). Output goes to `write`, what is wrong with the files to `warn`; `drained` waits for a
 * slow reader of `write` and `gone` says the reader left, which stops a channel replay at its next
 * entry (the old stream is read whole and ignores it). Never writes a file, never migrates, and makes no network or model call.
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

  if (files.length > 0 && options.summary) {
    refuseSession(options);

    const summary = await summarizeChannels({ folder, files });

    write(
      options.json ? `${JSON.stringify(summary, null, 2)}\n` : describeChannelsSummary(summary),
    );

    return;
  }

  if (files.length > 0) {
    await replayChannels({ options, files, write, warn, drained, gone });

    return;
  }

  await replayLegacyStream({ options: legacyOptionsOf(options), write, warn, folder });
}
