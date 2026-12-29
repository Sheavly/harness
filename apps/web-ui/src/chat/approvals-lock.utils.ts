import type { SessionStatus } from '../conversation/conversation.types.js';
import { CHAT_TEXT } from './chat.constants.js';

/**
 * Why the approvals cannot be answered now, in the page's words, or nothing when they can: the
 * conversation ended, it is (re)connecting and what is drawn may be of an earlier read, or its
 * stream is lost. An answer in any of those goes to a server that refuses it or to an id the page
 * can no longer vouch for.
 */
export function approvalsLockedReason(status: SessionStatus): string | undefined {
  if (status.phase === 'ended') return CHAT_TEXT.approvalsEnded;

  if (status.phase === 'connecting') return CHAT_TEXT.approvalsConnecting;

  return status.phase === 'failed' || status.viewsLost ? CHAT_TEXT.approvalsLost : undefined;
}
