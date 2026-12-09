import { now } from '@sheavly/core/clock/clock.helper';
import { observeBothRestores } from '@sheavly/host/conversations/restore-compare.helper';
import { compareRestores } from '@sheavly/host/conversations/restore-compare.utils';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { confinedCopy } from './copy-confinement.helper.js';
import { RESTORE_END_TOLERANCE_MS } from './restore-compare.constants.js';
import type { RestoreReport } from './restore-compare.types.js';
import { reportOf } from './restore-compare.utils.js';
import { ReadCountingStore } from './read-counting-store.service.js';

/**
 * Restores one stored conversation both ways (from its stream, and from its channels), compares what
 * a registry shows of each and reports it: equal or different, the fields that differ and counts,
 * never what the conversation says. `workspace` is a COPY of a workspace folder, holding
 * `conversations/<id>` (the copy of one conversation's folder); nothing of the conversation is
 * changed, but a restore may write the channel readers' `.idx` caches beside a long channel's log
 * (a cache the log always rebuilds). Refuses a folder under the user's `~/.sheavly` or `SHEAVLY_HOME`, where real conversations live, and a copy
 * that holds a symbolic link (`confinedCopy`).
 */
export async function compareStoredRestores(params: {
  workspace: string;
  id: ConversationId;
  env: NodeJS.ProcessEnv;
}): Promise<RestoreReport> {
  const workspace = await confinedCopy(params);
  const { id } = params;
  const store = new ReadCountingStore({ folder: workspace, onProblem: () => undefined });
  const seen = await observeBothRestores({ store, id, at: now() });
  const comparison = compareRestores({
    from: seen.stream,
    to: seen.channels,
    endedAtToleranceMs: RESTORE_END_TOLERANCE_MS,
  });

  return reportOf({
    comparison,
    withoutSessionIds: seen.lostSubAgents,
    streamBytesRead: store.streamBytes,
    channelBytesRead: store.channelBytes,
  });
}
