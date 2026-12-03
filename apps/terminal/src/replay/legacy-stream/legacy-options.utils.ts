/** @deprecated The old stream form exists only for conversations stored before channels; it is removed together with the old stream types. */

import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { ReplayOptionError } from '../../errors/replay.errors.js';
import type { ReplayOptions } from '../replay.types.js';
import type { LegacyReplayOptions } from './legacy-stream.types.js';

/** A `--from` value for an old stream: a whole number, the `seq` to start at. */
function seqOf(value: string): number {
  if (/^\d+$/.test(value)) return Number(value);

  throw new ReplayOptionError(
    `--from takes a seq, a whole number, for a conversation stored as a stream (got "${value}")`,
  );
}

/**
 * What the command line asks of a conversation stored as an old stream: `--from` is a `seq`
 * (a channel cursor is refused) and `--session` names the session. `--node` is for channels, so it
 * is refused, saying what to use instead. Throws `ReplayOptionError`, and the schema's error for
 * a session id that is not one.
 */
export function legacyOptionsOf(options: ReplayOptions): LegacyReplayOptions {
  if (options.node !== undefined) {
    throw new ReplayOptionError(
      '--node reads a conversation stored as channels; this one is stored as an old stream: use --session <id>',
    );
  }

  return {
    target: options.target,
    json: options.json,
    summary: options.summary,
    from: options.from === undefined ? 0 : seqOf(options.from),
    ...(options.session !== undefined && { session: sessionIdSchema.parse(options.session) }),
  };
}
