import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { ChannelFailedError, RefusedError } from '../errors/client.errors.js';
import { ResyncRequestedError } from '../errors/resync-requested.errors.js';
import type { FollowedView, FollowViewParams } from './follow-view.types.js';
import { subscribeChannels } from './subscribe.helper.js';

/**
 * Whether `error` means the view is to be asked for afresh: the server no longer holds the position
 * the client resumed from, or the fold says the view and the channel have parted.
 */
const asksAgain = (error: unknown) =>
  error instanceof ResyncRequestedError ||
  (error instanceof RefusedError && error.code === 'cursor_out_of_range');

/**
 * Follows a conversation's own channel as a view: the snapshot first, then the channel's entries
 * after it, so `view()` is the view as it stands and `onChange` is told each time it changes (not
 * for a frame that changes nothing in it). A dropped connection resumes after the last entry
 * (`subscribeChannels`), which gives the view the snapshot of that moment would; a position the
 * server no longer holds (`cursor_out_of_range`), a fold that throws `ResyncRequestedError` and a
 * call of `resync()` are each asked for again from `snapshot`, which replaces the view. Resolves once the server has accepted the first connection.
 *
 * `ended` rejects with `ChannelFailedError` when the channel ends `failed` (storing it failed, or its
 * conversation closed: nothing more will come, and an approvals claim is gone), with a refusal, and
 * with whatever `fold` or `onChange` throws; it resolves when the channel ends `completed` and when
 * `signal` aborts, which ends it quietly.
 */
export async function followChannelView<View>(
  params: FollowViewParams<View>,
): Promise<FollowedView<View>> {
  const { client, id, channel, fold, onChange, signal, approvals, capabilities } = params;
  let view = params.empty;
  // The connection in use, so `resync` can leave it without ending the following: a connection
  // left this way ends quietly, as an aborted one does, and `resyncing` tells it from the end.
  let leave = new AbortController();
  let resyncing = false;
  let finished = false;
  const open = (from: string) => {
    leave = new AbortController();

    return subscribeChannels({
      client,
      id,
      subscriptions: [{ channel, from }],
      signal: AbortSignal.any([signal, leave.signal]),
      ...(approvals !== undefined && { approvals }),
      ...(capabilities !== undefined && { capabilities }),
    });
  };
  // A resync asked for while the new connection is being opened aborts that opening: ask again.
  const reopen = async (): Promise<AsyncGenerator<SubscribeFrame> | undefined> => {
    for (;;) {
      resyncing = false;

      try {
        return await open('snapshot');
      } catch (caughtError) {
        if (signal.aborted) return undefined;

        if (!resyncing) throw caughtError;
      }
    }
  };
  const follow = async (frames: AsyncGenerator<SubscribeFrame>): Promise<void> => {
    for await (const frame of frames) {
      // The channel failed: storing it failed, or its conversation closed. What was read is not all
      // of it, and the connection, with a claim to answer approvals, is gone: a UI must be told.
      if (frame.type === 'end' && frame.reason === 'failed') {
        throw new ChannelFailedError({ channel });
      }

      const next = fold({ view, frame });

      if (next === view) continue;

      view = next;
      onChange(view);
    }
  };
  // Whether the view is to be asked for afresh: the server no longer holds the position, the fold
  // asked for it, or the caller did. Anything else that stops it is thrown, and an abort is the
  // caller leaving.
  const followsAgain = async (frames: AsyncGenerator<SubscribeFrame>): Promise<boolean> => {
    try {
      await follow(frames);

      return resyncing;
    } catch (caughtError) {
      if (signal.aborted) return false;

      if (!asksAgain(caughtError)) throw caughtError;

      return true;
    }
  };
  const run = async (first: AsyncGenerator<SubscribeFrame>): Promise<void> => {
    let frames: AsyncGenerator<SubscribeFrame> | undefined = first;

    try {
      while (frames && (await followsAgain(frames))) frames = await reopen();
    } finally {
      finished = true;
    }
  };
  const resync = () => {
    if (finished || signal.aborted) return;

    resyncing = true;
    leave.abort();
  };

  return { view: () => view, ended: run(await open('snapshot')), resync };
}
