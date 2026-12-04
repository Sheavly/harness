import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import type { AttachmentInput } from '@sheavly/protocol/attachment/attachment.types';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import type { LiveFrame } from '@sheavly/protocol/subscription/subscription.types';
import type { RemoteConversation } from '../client/conversation.service.js';
import { sendPrompt } from '../client/prompt-run.helper.js';
import { RunEndWatch } from '../client/run-end.service.js';
import { BackendError } from '../errors/backend.errors.js';
import { settleBackground } from './background.helper.js';
import { CAPTURE_SETTLE_MS } from './workbook.constants.js';
import type { CaptureReport } from './workbook.types.js';

/**
 * Sends the prompt and follows the conversation's channels while its run goes, and the work it
 * leaves behind. Every entry of every channel is told to `onEntry` (once) in the order it arrives,
 * and what an item says as it happens to `onLive`. It resolves with how the main agent's last run
 * ended, once the prompt's run has ended, the finite background work has settled (the backend
 * ends the prompt when the model does, then starts a run of its own to deliver what finished, and
 * that run is recorded too) and the channels of the nodes that ended have delivered their last
 * entries; `outcome` is nothing when the run did not end by then (it was stopped). `capture` says
 * how complete the recording is: whether the channels settled within `CAPTURE_SETTLE_MS`, which
 * were read only from their tail, and how many entries came after the recording stopped and were
 * dropped.
 *
 * A failed main run throws `BackendError`. So does a channel or the tree that can no longer be
 * followed, saying why, since without them the counts that settling waits on no longer move.
 * `signal` stops the prompt and the wait (the check's approval watcher failing); `interrupt` is
 * the user's Ctrl+C, which also stops them and throws its reason once the run has ended. What is
 * told after either has stopped is dropped: the recorder it feeds may already be closed.
 */
export async function sendAndRecord(params: {
  conversation: RemoteConversation;
  text: string;
  /** Files sent with the text, already read and checked. */
  attachments?: AttachmentInput[];
  onEntry: (entry: AttachedSource) => void;
  onLive: (frame: LiveFrame) => void;
  signal: AbortSignal;
  interrupt: AbortSignal;
  /** How long to wait for the channels to settle; `CAPTURE_SETTLE_MS` unless a test shortens it. */
  settleMs?: number;
}): Promise<{ outcome: RunOutcome | undefined; capture: CaptureReport }> {
  const {
    conversation,
    text,
    attachments,
    onEntry,
    onLive,
    signal,
    interrupt,
    settleMs = CAPTURE_SETTLE_MS,
  } = params;
  const combined = AbortSignal.any([signal, interrupt]);

  combined.throwIfAborted();

  const watch = new RunEndWatch();
  const stopFollowing = new AbortController();
  const feedFailed = new AbortController();
  // A follower's failure is kept and read below, and it also stops the wait for background work:
  // without the feed or the tree that work's counts no longer move, so waiting on them would only
  // run out.
  const failureOf = (ended: Promise<void>) =>
    ended.then(
      () => undefined,
      (caughtError: unknown) => {
        feedFailed.abort();

        return caughtError;
      },
    );
  const stopped = () => stopFollowing.signal.aborted || (signal.aborted && !interrupt.aborted);
  const failures: Promise<unknown>[] = [];
  let outcome: RunOutcome | undefined;
  let settled: boolean;
  let tailedChannels: string[];
  let droppedAfterStop = 0;

  try {
    // The counts `settleBackground` waits on come from the conversation's tree. Both it and the
    // channels are opened inside this `try`, so one that fails to open leaves the other stopped.
    const tree = await conversation.watchBackground({
      listener: () => undefined,
      signal: stopFollowing.signal,
    });

    failures.push(failureOf(tree.ended));

    const capture = await conversation.captureChannels({
      onEntry: (entry) => {
        if (stopped()) {
          droppedAfterStop += 1;

          return;
        }

        watch.hear(entry);
        onEntry(entry);
      },
      onLive: (frame) => {
        if (!stopped()) onLive(frame);
      },
      signal: stopFollowing.signal,
    });

    failures.push(failureOf(capture.ended));

    // Skills mentioned by the prompt run with it, as in the chat.
    const sent = await sendPrompt({
      conversation,
      watch,
      text,
      attachments,
      signal: combined,
      feedLost: feedFailed.signal,
    });

    outcome = watch.lastOutcome(sent.node) ?? sent.ended?.outcome;

    await settleBackground({
      conversation,
      signal: AbortSignal.any([combined, feedFailed.signal]),
    });
    settled = await capture.settled(AbortSignal.any([combined, AbortSignal.timeout(settleMs)]));
    tailedChannels = capture.tailed();

    outcome = watch.lastOutcome(sent.node) ?? outcome;
    // Interrupted while waiting: the run is saved as interrupted, not as a completed one.
    interrupt.throwIfAborted();
  } finally {
    stopFollowing.abort();
  }

  const failure = (await Promise.all(failures)).find((each) => each !== undefined);

  if (failure instanceof Error) throw failure;

  if (failure !== undefined) {
    throw new BackendError({ message: 'The live stream failed', cause: failure });
  }

  return { outcome, capture: { settled, tailedChannels, droppedAfterStop } };
}
