import type { LiveFrameHeader } from '@sheavly/protocol/live/live.types';

/**
 * One live frame as `followFrames` yields it: the header the contract's schema parsed (its stream
 * is one that was asked for, its media type one of the allow-list) and the payload, at most 2 MiB.
 * The bytes are the server's claim of an image, never checked against the media type here: whoever
 * draws them decodes them as hostile input.
 */
export type FollowedFrame = { header: LiveFrameHeader; bytes: Uint8Array };
