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
