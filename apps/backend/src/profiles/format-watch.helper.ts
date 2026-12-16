import type { FormatWatch } from '@sheavly/host/conversations/format-watch.service';
import type { FormatEvent } from '@sheavly/storage/conversation-format/format-upgrade.types';

/**
 * Tells the host's `FormatWatch` what the conversation store reports of an upgrade: how far the
 * step is, and which version it goes from (the watch hears only the steps that give a conversation
 * its channels and tree). A refusal is not the watch's business: the call that met it fails with
 * it. Counts only.
 */
export function tellFormatWatch(params: { watch: FormatWatch; event: FormatEvent }): void {
  const { watch, event } = params;

  if (event.kind === 'progress') {
    watch.progress({ id: event.id, from: event.from, done: event.done, total: event.total });
  }
}
