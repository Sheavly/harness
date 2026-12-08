import type { FormatWatch } from '@sheavly/host/conversations/format-watch.service';
import type { FormatEvent } from '@sheavly/storage/conversation-format/format-upgrade.types';

/**
 * Tells the host's `FormatWatch` what the conversation store reports of an upgrade: how far the
 * step is, and that the steps ran to the end. A refusal is not the watch's business: the call that
 * met it fails with it. Counts only.
 */
export function tellFormatWatch(params: { watch: FormatWatch; event: FormatEvent }): void {
  const { watch, event } = params;

  if (event.kind === 'progress') {
    watch.progress({ id: event.id, done: event.done, total: event.total });

    return;
  }

  if (event.kind === 'upgraded') watch.upgraded(event.id);
}
