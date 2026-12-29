import type { SessionStatus } from '../conversation/conversation.types.js';
import { CHAT_TEXT } from './chat.constants.js';

/** What the page says of a conversation's state, in one phrase: the phase, or that it is working. */
export function phaseWords(status: SessionStatus): string {
  switch (status.phase) {
    case 'connecting':
      return CHAT_TEXT.connecting;
    case 'ended':
      return CHAT_TEXT.ended;
    case 'failed':
      return CHAT_TEXT.failed;
    case 'live':
      return status.busy ? CHAT_TEXT.busy : CHAT_TEXT.idle;
  }
}
