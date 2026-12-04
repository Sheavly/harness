import type { ResolvedAttachment } from '@sheavly/core/attachment/attachment.types';

/**
 * What one API takes of a file sent as it is: the media types it maps, and the most base64
 * characters of one file it accepts. A file past the size is named in text instead of sent, since
 * a request the API refuses fails again on every later turn of the conversation.
 */
export type NativeFileRule = {
  /** How errors name the API. */
  api: string;
  types: readonly string[];
  maxDataChars: number;
};

/** Why a file is named in text instead of sent. */
export type UnsentReason = 'tool_error' | 'too_large';

/** The files of one message an adapter sends as they are, and the lines naming those it does not. */
export type FileSplit = { send: ResolvedAttachment[]; lines: string[] };
