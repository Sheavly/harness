import type { AttachmentInput } from '@sheavly/protocol/attachment/attachment.types';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import { BackendError } from '../errors/backend.errors.js';
import { PROMPT_STOP_WAIT_MS } from './client.constants.js';
import type { RunEnded } from './client.types.js';
import type { RemoteConversation } from './conversation.service.js';
import type { RunEndWatch } from './run-end.service.js';

/**
 * Sends `text` and resolves with the agent node that carries the run and how that run ended, read
 * from the node's channel through `watch` (which must be fed every entry the conversation's
 * channels carry, from before the prompt is sent): the run that answers the prompt's message,
 * whether it started at once or waited in the conversation's queue. Aborting `signal` asks the
 * backend to stop the prompt and goes on waiting for its end, at most `PROMPT_STOP_WAIT_MS`; `ended`
 * is then nothing if it did not come. A failed run throws `BackendError`, with the loop's reason
 * when it said one; a refused send throws `RefusedError`.
 */
export async function sendPrompt(params: {
  conversation: Pick<RemoteConversation, 'submit' | 'stop'>;
  watch: RunEndWatch;
  text: string;
  /** Files sent with the text, inline or uploaded references (`inlineAttachment`). */
  attachments?: AttachmentInput[] | undefined;
  signal: AbortSignal;
  /**
   * Aborted when the entries `watch` is fed from can no longer be followed: the run's end can never
   * be told, so the wait stops at once and `ended` is nothing, and the caller says why.
   */
  feedLost?: AbortSignal;
}): Promise<{ node: NodeId; ended: RunEnded | undefined }> {
  const {
    conversation,
    watch,
    text,
    attachments,
    signal,
    feedLost = new AbortController().signal,
  } = params;

  signal.throwIfAborted();

  const sent = await conversation.submit(text, attachments);
  const giveUp = new AbortController();
  let stopping: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;
  const stop = () => {
    stopping = conversation.stop();
    timer = setTimeout(() => giveUp.abort(), PROMPT_STOP_WAIT_MS);
  };

  signal.addEventListener('abort', stop, { once: true });

  if (signal.aborted) stop();

  try {
    const ended = await watch.ended({
      messageId: sent.messageId,
      node: sent.node,
      signal: AbortSignal.any([giveUp.signal, feedLost]),
    });

    await stopping;

    if (ended?.outcome === 'failed') {
      throw new BackendError({
        message:
          ended.error === undefined
            ? 'The model run failed before completing. The backend log contains the original error.'
            : `[message ${sent.messageId}] ${ended.error}`,
      });
    }

    return { node: sent.node, ended };
  } finally {
    signal.removeEventListener('abort', stop);
    clearTimeout(timer);
  }
}
