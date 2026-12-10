import type { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';
import type { SessionId } from '@sheavly/protocol/session/session.types';

/**
 * What the `attachments` run service reads one conversation's files with: its own store, and the
 * run's types, which an app knows only after its extensions have activated (the service is built
 * before), so they are asked at each call and throw until then.
 */
export type AttachmentAccess = { store: AttachmentStore; types: () => AttachmentTypes };

/**
 * What the `history` run service reads one conversation's stored histories with: the log of a
 * session, as the conversation's store keeps it. Only the host's scope holds it; an extension
 * reaches a log through the scope, never this.
 */
export type HistoryAccess = {
  logOf: (params: { session: SessionId; main: boolean }) => HistoryLog;
};

/**
 * The loop's runner for one nested session, which `child-sessions` calls from `runChild` with the
 * run's full registries. The app passes the loop's `runSession`: the extension never holds it.
 */
export type RunLoop = typeof runSession;
