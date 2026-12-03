import type { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import type { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';

/**
 * What the `attachments` run service reads one conversation's files with: its own store, and the
 * run's types, which an app knows only after its extensions have activated (the service is built
 * before), so they are asked at each call and throw until then.
 */
export type AttachmentAccess = { store: AttachmentStore; types: () => AttachmentTypes };

/**
 * The loop's runner for one nested session, which `child-sessions` calls from `runChild` with the
 * run's full registries. The app passes the loop's `runSession`: the extension never holds it.
 */
export type RunLoop = typeof runSession;
