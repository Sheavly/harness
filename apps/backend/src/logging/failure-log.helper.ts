import type { LogSink } from '@sheavly/logger/logger/logger.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { failureEntry } from '@sheavly/storage/conversation-store/conversation-log.utils';

/**
 * Writes the failures a conversation's runs record (`failureEntry`: a failed run, a failed hook, a
 * tool that ended with an error) to its log, as the registry's run feed hears them: one line each,
 * made with the time the event was stamped and the model its session ran on then. `sink` is the
 * conversation's own file and nothing else, so a failure is not also on stderr.
 *
 * A write that fails never fails the run: `onWriteFailed` is told once, with no entry and no error,
 * since the entry is private and the file is what is failing. Returns the function that stops it.
 */
export function logRunFailures(params: {
  sessions: Pick<SessionRegistry, 'subscribeRun' | 'get'>;
  conversationId: ConversationId;
  sink: LogSink;
  onWriteFailed: () => void;
}): () => void {
  const { sessions, conversationId, sink, onWriteFailed } = params;
  let told = false;
  const failed = () => {
    if (told) return;

    told = true;
    onWriteFailed();
  };

  return sessions.subscribeRun((record) => {
    if (!('event' in record)) return;

    const entry = failureEntry({
      record,
      conversationId,
      modelId: sessions.get(record.sessionId)?.modelId,
    });

    if (!entry) return;

    // A sink that throws before it returns a promise is a rejection too, so one path reports both.
    new Promise<void>((resolve) => {
      resolve(sink(entry));
    }).catch(failed);
  });
}
