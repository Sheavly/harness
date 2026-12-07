import { errorMessage } from '@sheavly/runtime/errors/errors.utils';

/**
 * What the user asked to replay has nothing to replay: the folder isn't there, or holds no
 * channels and no run's `channels.jsonl`. The message says where it looked, and for a conversation
 * or a run stored in an older form, what to do about it.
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
 * A channel's file, or a run's log of channels, could not be read (it vanished, or the system
 * refused it). It names the file and the system's reason, never what the file held: a stored
 * conversation is private.
 */
export class ReplayReadError extends Error {
  override name = 'ReplayReadError';

  /** `channel` is a conversation's channel, whose file is `channels/<channel>.jsonl`; `file` a run's own. */
  constructor(params: ({ channel: string } | { file: string }) & { cause: unknown }) {
    const file = 'file' in params ? params.file : `channels/${params.channel}.jsonl`;

    super(`Could not read ${file}: ${errorMessage(params.cause)}`, { cause: params.cause });
  }
}

/** The replay command line has an option it can't use; the message shows how to write it. */
export class ReplayOptionError extends Error {
  override name = 'ReplayOptionError';
}
