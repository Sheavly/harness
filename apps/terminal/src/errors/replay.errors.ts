import { errorMessage } from '@sheavly/runtime/errors/errors.utils';

/**
 * What the user asked to replay has no stored stream: the folder isn't there, or holds neither a
 * conversation's `stream.jsonl` nor a run's `sessions.sse`. The message says where it looked.
 */
export class ReplayNotFoundError extends Error {
  override name = 'ReplayNotFoundError';
  /** The folder, as given. */
  readonly wanted: string;

  constructor(params: { wanted: string; message: string }) {
    super(params.message);
    this.wanted = params.wanted;
  }
}

/** Replay's output (stdout) failed for a reason other than its reader having gone away. */
export class ReplayOutputError extends Error {
  override name = 'ReplayOutputError';

  constructor(cause: unknown) {
    super(`Could not write the replay: ${errorMessage(cause)}`, { cause });
  }
}

/**
 * A channel's file could not be read (it vanished, or the system refused it). It names the file and
 * the system's reason, never what the file held: a stored conversation is private.
 */
export class ReplayReadError extends Error {
  override name = 'ReplayReadError';

  constructor(params: { channel: string; cause: unknown }) {
    super(`Could not read channels/${params.channel}.jsonl: ${errorMessage(params.cause)}`, {
      cause: params.cause,
    });
  }
}

/** The replay command line has an option it can't use; the message shows how to write it. */
export class ReplayOptionError extends Error {
  override name = 'ReplayOptionError';
}
