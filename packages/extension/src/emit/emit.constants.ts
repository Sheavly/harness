import type { CursorKind } from '@sheavly/protocol/channel/channel.types';
import type { NoneUnlisted, UnlistedCursorKind } from './emit.types.js';

/** How many characters of a caller's kind or topic an emit error message quotes. */
export const MAX_QUOTED_EMITTED_CHARS = 80;

/**
 * The cursors a node kind's channel may use: a gapless sequence (the default), or, for a kind
 * that streams bytes, a byte offset. They are the protocol's own cursor kinds: a kind renamed,
 * removed or added there fails here at compile time.
 */
export const NODE_KIND_CURSORS = ['sequence', 'byte'] as const satisfies readonly CursorKind[];

/** Compiles only while every protocol cursor kind is in `NODE_KIND_CURSORS`. */
const _everyCursorKindListed: NoneUnlisted<UnlistedCursorKind> = true;
