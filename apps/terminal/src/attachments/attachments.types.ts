import type {
  AttachmentInput,
  AttachmentLabel,
} from '@sheavly/protocol/attachment/attachment.types';

/** A file staged for the next message: what is sent, and what is shown (the name is always set). */
export type StagedFile = {
  input: AttachmentInput;
  label: AttachmentLabel & { name: string };
};

/** What staging one typed path came to: the file staged, or why it was refused. */
export type StageOutcome =
  { kind: 'staged'; file: StagedFile } | { kind: 'refused'; path: string; reason: string };

/** The part of an open file handle the bounded read uses, so a test can stand one in. */
export type ReadableFile = {
  stat: () => Promise<{ size: number; isFile: () => boolean }>;
  read: (
    buffer: Uint8Array,
    offset: number,
    length: number,
    position: number,
  ) => Promise<{ bytesRead: number }>;
  close: () => Promise<void>;
};

/** Opens `file` for reading without waiting for a writer (a named pipe must not block it). */
export type OpenReadable = (file: string) => Promise<ReadableFile>;

/** What a bounded read came to: the file's bytes, or the reason it was refused. */
export type BoundedRead = { kind: 'read'; bytes: Uint8Array } | { kind: 'refused'; reason: string };

/** The files a person sent with a message, taken from the stage when it was sent. */
export type SentFiles = {
  /** What the message carries. */
  inputs: AttachmentInput[];
  /** The staged files it was taken from, which are all that is cleared once it is sent. */
  files: readonly StagedFile[];
};
