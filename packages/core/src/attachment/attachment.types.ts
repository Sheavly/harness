import type {
  AttachmentFacts,
  AttachmentRef,
  StoredAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { Message, ToolMessage } from '@sheavly/protocol/message/message.types';
import type { AttachmentFitters } from './attachment-fitters.service.js';
import type { AttachmentTypes } from './attachment-types.service.js';

/** What the bytes of an image say about it: its format and its size in pixels. */
export type ImageInfo = { mediaType: string; width: number; height: number };

/** What an attachment type is given to read: the bytes, and what the file was called. */
export type AttachmentBytes = { bytes: Uint8Array; mediaType: string; name?: string | undefined };

/**
 * A kind of file a run understands. The core has one (images, which models see natively); every
 * other is contributed by an extension, so a new format never changes the core. A type owns the
 * media types it lists: two types claiming one is a mistake the registry refuses.
 */
export type AttachmentType = {
  /** Unique, named `<owner>.<name>` like every contribution (`core.image`, `pdf.document`). */
  name: string;
  /** The media types this type takes, lowercase `type/subtype`. */
  mediaTypes: readonly string[];
  /**
   * Checks that the bytes really are what the media type says, and returns the facts to keep with
   * the reference (an image's `width` and `height`). It runs before anything is stored, on bytes a
   * caller sent, so it must treat them as hostile: bound its work, and never run what they hold.
   *
   * @throws AttachmentError `invalid_attachment`, with a message that says what is wrong.
   */
  inspect(file: AttachmentBytes): AttachmentFacts;
  /**
   * How a model reads the file as text, when it has a text form (a spreadsheet's sheets, a PDF's
   * words). Absent for a file with none: the model gets a placeholder. It runs on bytes already
   * checked by `inspect`, and may be costly, so the loop calls it only for a file the provider
   * does not take as it is. It must stop when `signal` aborts (after `TEXT_FORM_TIMEOUT_MS`, or
   * when the call's own deadline or the run's abort comes first, the call goes on without it) and
   * should give at most `MAX_ATTACHMENT_TEXT_CHARS` characters: a longer text is cut. It must not
   * hold the event loop: a timer cannot fire while a parser runs without yielding, so heavy work
   * belongs in a worker or in steps that yield. Whatever it throws, the file is named instead.
   *
   * @throws AttachmentError `invalid_attachment` for a file that cannot be read after all.
   */
  toText?(file: AttachmentBytes & { signal: AbortSignal }): Promise<string>;
};

/** What a fitter made of one file: the files that replace it, and what was done. */
export type FittedFiles = {
  /** At most `MAX_FITTED_FILES`, in the order the model should read them. */
  files: AttachmentBytes[];
  /** One short sentence on what was done (`scaled from 1280x30058 to 1280x8000`). */
  account: string;
};

/**
 * Makes an image that is past what the model in use takes (`Provider.nativeLimits`) fit, so the
 * file is kept instead of refused: scaled down, or cut into tiles when scaling would leave it
 * unreadable. An extension contributes one for the media types it can decode; the core decodes
 * nothing. It runs before anything is stored, on bytes a caller sent, so it must treat them as
 * hostile: cap the pixels it will decode before it decodes (a small file can hold a huge image),
 * bound its time and memory, and stop when `signal` aborts. It must not hold the event loop:
 * decoding belongs in a worker.
 */
export type AttachmentFitter = {
  /** Unique, named `<owner>.<name>` like every contribution (`image-scale.sharp`). */
  name: string;
  /** The media types this fitter takes, lowercase `type/subtype`. One fitter owns a media type. */
  mediaTypes: readonly string[];
  /**
   * The files that replace `file`, each with no side longer than `maxImageSide` (the core checks
   * this and refuses a result that breaks it), or `undefined` when it cannot make it fit. The
   * results are inspected by their attachment type like any upload.
   */
  fit(params: {
    file: AttachmentBytes;
    maxImageSide: number;
    signal: AbortSignal;
  }): Promise<FittedFiles | undefined>;
};

/** What an ingest keeps of one input: the files to store, and what was done to make them fit. */
export type FittedInput = { files: AttachmentBytes[]; account?: string };

/**
 * What an ingest needs to fit an image to the model in use: the run's fitters, and the most pixels
 * on a side the model takes (`Provider.nativeLimits.maxImageSide`, read when the file is kept).
 */
export type ImageFit = { fitters: AttachmentFitters; maxImageSide: number };

/** An attachment type that has a text form. */
export type TextAttachmentType = AttachmentType & Required<Pick<AttachmentType, 'toText'>>;

/**
 * One conversation's attachments: the bytes of the files its messages refer to. It only keeps
 * bytes, with a quota; checking them is the attachment type's job, done before `put`. A reference
 * belongs to the conversation that made it: one from another conversation is `not_found`,
 * whatever it names. Every method rejects with an `AttachmentError`. The app holds the whole store.
 */
export type AttachmentStore = {
  /**
   * Keeps `bytes` and returns the reference with the size. `facts` are what the type read from
   * them; the store keeps them and trusts them, so only `ingestAttachment` calls it. Rejects
   * `quota_exceeded` when the conversation holds as much as it may.
   */
  put(params: {
    bytes: Uint8Array;
    mediaType: string;
    name?: string | undefined;
    facts?: AttachmentFacts | undefined;
  }): Promise<StoredAttachment>;
  /** What `put` returned for `ref`, without the bytes. */
  info(ref: AttachmentRef): Promise<StoredAttachment>;
  /** The record and the bytes of `ref`. */
  read(ref: AttachmentRef): Promise<{ attachment: StoredAttachment; bytes: Uint8Array }>;
  /**
   * Removes the record and the bytes of `ref` and gives back their room in the quota (the count
   * and the bytes). It resolves for a reference that is unknown, malformed, already deleted or of
   * another conversation (nothing of it is touched): a delete is safe to repeat and to run as
   * cleanup. Afterwards `info` and `read` say `not_found`. Rejects only with an `AttachmentError`
   * (`unavailable` when storage fails), so a caller that cleans up after a failure can swallow it.
   */
  delete(ref: AttachmentRef): Promise<void>;
};

/**
 * What a run keeps and understands attachments with: the types its extensions contribute and the
 * conversation's store. A run without it holds none, and a child run is given its parent's, so the
 * whole tree of sessions shares one store and one set of types.
 */
export type RunAttachments = {
  types: AttachmentTypes;
  store: AttachmentStore;
  /** What makes an image past the model's limit fit, when an extension contributes one. */
  fitters?: AttachmentFitters | undefined;
};

/**
 * What reading a window of an attachment's text gives. `text` is the whole block for the model:
 * the placeholder with the reference, the fenced and neutralized window and the note on where it
 * sits and how to go on. Nothing in any answer says why a reference was refused: an unknown one, a
 * malformed one and another conversation's are all `not_found`.
 */
export type AttachmentTextRead =
  | { status: 'text'; text: string }
  | { status: 'past_end'; total: number }
  | { status: 'no_text_form' }
  | { status: 'not_found' }
  | { status: 'unavailable' };

/**
 * What `describe` gives for one reference: the store's record of the file (its reference, media
 * type, name, size and facts, never its bytes), or why there is none. As everywhere, an unknown
 * reference, a malformed one and another conversation's are all `not_found`.
 */
export type AttachmentDescription =
  | { status: 'found'; attachment: StoredAttachment }
  | { status: 'not_found' }
  | { status: 'unavailable' };

/**
 * What an extension may do with the run's attachments: read the text form of one file of this
 * conversation, describe one, and ask whether the run takes a media type. It never gives bytes or
 * a store, and a reference of another conversation is `not_found`.
 */
export type AttachmentReader = {
  /**
   * The store's record of the file `attachment` names, checked to be the one asked for, so a
   * message can carry it (`start_agent` hands a sub-agent files this way). Rejects with the abort
   * reason when `signal` aborts; every other failure is an answer, never a rejection.
   */
  describe(params: { attachment: string; signal: AbortSignal }): Promise<AttachmentDescription>;
  /**
   * The characters `offset` to `offset + length` of the attachment's text form (the text the model
   * is shown, cleaned and counted as in a message; `length` is held to
   * `MAX_READ_ATTACHMENT_CHARS`). Rejects with the abort reason when `signal` aborts; every other
   * failure is an answer, never a rejection.
   */
  readText(params: {
    attachment: string;
    offset: number;
    length: number;
    signal: AbortSignal;
  }): Promise<AttachmentTextRead>;
  /** Whether a type of the run takes `mediaType` (`attach_file` offers only those). */
  takes(mediaType: string): boolean;
};

/** A file a rollback could not delete, and why. */
export type LeftoverFile = { attachment: AttachmentRef; cause: unknown };

/**
 * A file with its bytes in it, as a provider is given one: base64, ready for a request. It holds
 * no facts: those are text an extension wrote, and nothing a provider sends needs them.
 */
export type ResolvedAttachment = {
  mediaType: string;
  name?: string | undefined;
  data: string;
};

/**
 * A message as a provider is sent it: the same as the stored message, except that its attachments
 * carry their bytes, and only the ones the provider takes as they are. Every other attachment is
 * already text in the message. The loop resolves them right before a call, so an adapter only
 * ever sees this, and never a reference it cannot read.
 */
export type ProviderMessage =
  | Extract<Message, { role: 'assistant' }>
  | (Omit<Extract<Message, { role: 'user' }>, 'attachments'> & {
      attachments?: ResolvedAttachment[];
    })
  | (Omit<ToolMessage, 'attachments'> & { attachments?: ResolvedAttachment[] });
