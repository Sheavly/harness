import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { TreeChannelEntry } from '@sheavly/protocol/tree/tree.types';

/** What `follow` hears: an event of the run feed, or a queue notice the tree channel stored. */
export type Followed =
  | { kind: 'event'; messageId: MessageId | undefined; at: number; event: EntryEvent }
  | {
      kind: 'queue';
      messageId: undefined;
      update: Extract<
        TreeChannelEntry,
        { type: 'queue_changed' | 'prompt_started' | 'prompt_refused' }
      >;
    };
