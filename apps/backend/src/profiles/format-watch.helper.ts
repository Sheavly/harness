import type { FormatWatch } from '@sheavly/host/conversations/format-watch.service';
import type { FormatEvent } from '@sheavly/storage/conversation-format/format-upgrade.types';
import { CHANNEL_LAYOUT_VERSION } from './format-watch.constants.js';

/**
 * Tells the host's `FormatWatch` what the conversation store reports of an upgrade: how far the
 * step is, and that the steps ran to the end. Only the part of an upgrade that gives a conversation
 * its channels and tree is told (`CHANNEL_LAYOUT_VERSION`): the steps after it change nothing the
 * stored migration reports. A refusal is not the watch's business: the call that met it fails with
 * it. Counts only.
 */
export function tellFormatWatch(params: { watch: FormatWatch; event: FormatEvent }): void {
  const { watch, event } = params;

  if (event.kind === 'progress') {
    if (event.from < CHANNEL_LAYOUT_VERSION) {
      watch.progress({ id: event.id, done: event.done, total: event.total });
    }

    return;
  }

  if (event.kind === 'upgraded' && event.from < CHANNEL_LAYOUT_VERSION) watch.upgraded(event.id);
}
