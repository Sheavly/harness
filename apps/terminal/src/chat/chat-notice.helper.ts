import { plainTerminalText } from '../render/terminal-text.utils.js';
import type { ChatAttachments } from './chat-attachments.service.js';
import type { HearingHooks } from './chat.types.js';
import type { OwedMessages } from './owed-messages.service.js';

/**
 * What the chat does with one of the tree's notices of the backend's queue: shows what waits, says
 * what the backend's model will not see of a line's files, and, for a line the backend refused,
 * what it said, and pays the line off `owed`.
 */
export function hearQueueNotice(params: {
  item: Parameters<HearingHooks['onNotice']>[0];
  owed: OwedMessages;
  attachments: ChatAttachments;
  showQueue: (queued: readonly string[]) => void;
  print: (text: string) => void;
}): void {
  const { item, owed, attachments, showQueue, print } = params;

  switch (item.type) {
    case 'queue_changed':
      showQueue(item.queued);
      // Lines a client's edit took out of the queue neither start nor are refused.
      for (const id of item.dropped ?? []) owed.settle(id);
      break;
    case 'prompt_started':
      showQueue(item.queued);

      // The backend says what its model will not see, whichever client sent the files.
      for (const line of attachments.serverNotice(item)) print(line);
      break;
    case 'prompt_refused':
      showQueue(item.queued);
      print(`✗ ${plainTerminalText(item.text)}: ${plainTerminalText(item.error)}`);
      owed.settle(item.messageId);
      break;
  }
}
