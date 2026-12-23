import { followLiveFrames } from '@sheavly/host/conversations/live-frames.helper';
import type { Conversations } from '@sheavly/host/conversations/conversations.service';
import { LOG_EVENT } from '../logging/logging.constants.js';
import type { BackendLogs } from '../logging/logging.types.js';
import type { ApiHandlers, LiveRouteName } from './api.types.js';
import { liveFramesResponse } from './live-stream.helper.js';

/**
 * The handler of the live frames route. The body is the contract's (one to four distinct stream
 * names, already parsed); the follower is bound to the request's signal, so a client that leaves
 * gives its slot back. A request the host cannot serve is refused here, before the stream opens, as
 * an HTTP failure: an unknown conversation is `not_found`, one with as many live followers as it
 * may serve `too_many_subscriptions`. A name nobody declares is not refused: it stays silent. A
 * frame that cannot be written is skipped and logged for the conversation, never sent.
 */
export function liveHandlers(params: {
  conversations: Conversations;
  logs: BackendLogs;
}): Pick<ApiHandlers, LiveRouteName> {
  const { conversations, logs } = params;
  // One frame is handed to every follower of its stream as the same object, so it is the frame
  // that is told once, not each follower that fails to write it.
  const told = new WeakSet<object>();

  return {
    streamLiveFrames: ({ c, id, body }) =>
      liveFramesResponse({
        frames: followLiveFrames({
          live: conversations.get(id),
          streams: body.streams,
          signal: c.req.raw.signal,
        }),
        onSkipped: (frame) => {
          if (told.has(frame)) return;

          told.add(frame);

          // Fixed fields, no error object and no stack: the frame is a stranger's and a schema
          // error can quote it. Never the bytes.
          logs.conversation(id).error(LOG_EVENT.LIVE_FRAME_SKIPPED, { seq: frame.seq });
        },
      }),
  };
}
