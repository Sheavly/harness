import {
  MAX_ATTACHMENT_BYTES,
  MAX_FACT_TEXT_CHARS,
  MAX_MESSAGE_ATTACHMENT_BYTES,
} from '@sheavly/protocol/attachment/attachment.constants';
import {
  attachmentNameSchema,
  mediaTypeSchema,
} from '@sheavly/protocol/attachment/attachment.validator';
import { AttachmentError } from '../errors/attachment.errors.js';
import type { NativeLimits } from '../provider/provider.types.js';
import { escapedLine } from '../text/text.utils.js';
import type { AttachmentFitters } from './attachment-fitters.service.js';
import { FIT_TIMEOUT_MS, MAX_FITTED_FILES } from './attachment.constants.js';
import type {
  AttachmentBytes,
  AttachmentFitter,
  FittedFiles,
  FittedInput,
  ImageFit,
} from './attachment.types.js';
import { readImageHeader } from './inspect-image.utils.js';

/** True if `file` is an image whose header states a side past `maxSide`. */
function pastSide(params: { file: AttachmentBytes; maxSide: number }): boolean {
  const info = readImageHeader(params.file.bytes);

  return info !== undefined && Math.max(info.width, info.height) > params.maxSide;
}

/** The refusal for an image that could not be fitted, which says what the sender can do. */
function notFitted(params: { maxSide: number; cause?: unknown }): AttachmentError {
  return new AttachmentError({
    reason: 'invalid_attachment',
    message: `The image has a side longer than ${params.maxSide} pixels, the most the model in use takes, and could not be scaled to fit. Resize or crop it, then send it again.`,
    cause: params.cause,
  });
}

/**
 * A copy of one returned file when it is what it says it is: an image whose own header names its
 * media type, with a side within `maxSide`, and a name and media type the protocol accepts. The
 * copy is what is inspected and stored, so a fitter that keeps its buffer cannot change the bytes
 * after the check. `undefined` for anything else, so a file with no readable header never passes.
 */
function acceptedFile(params: {
  file: AttachmentBytes;
  maxSide: number;
  /** What the files accepted so far hold: this one must still fit a message beside them. */
  heldBytes: number;
}): AttachmentBytes | undefined {
  const { file, maxSide, heldBytes } = params;
  const { bytes, mediaType, name } = file;

  if (!(bytes instanceof Uint8Array)) return undefined;

  // The length is read once and held to what a file and a message may hold before any copy is made.
  const length = bytes.byteLength;

  if (length > MAX_ATTACHMENT_BYTES || heldBytes + length > MAX_MESSAGE_ATTACHMENT_BYTES) {
    return undefined;
  }

  // The copy is the only thing read from here on, so a buffer the fitter still holds, or a subclass
  // with its own accessors, cannot show the check one thing and the store another.
  const copy = new Uint8Array(bytes.buffer, bytes.byteOffset, length).slice();
  const info = readImageHeader(copy);
  const valid =
    info?.mediaType === mediaType &&
    Math.max(info.width, info.height) <= maxSide &&
    mediaTypeSchema.safeParse(mediaType).success &&
    (name === undefined || attachmentNameSchema.safeParse(name).success);

  return valid ? { bytes: copy, mediaType, name } : undefined;
}

/** What the fitter returned, checked and copied: a few image files, each within what the model takes. */
function checkedFitted(params: { fitted: FittedFiles | undefined; maxSide: number }): FittedInput {
  const { fitted, maxSide } = params;
  const returned: unknown = fitted?.files;

  // The fitter is extension code: what it returns is held to the limit it was given, not trusted.
  if (!Array.isArray(returned) || returned.length === 0 || returned.length > MAX_FITTED_FILES) {
    throw notFitted({ maxSide });
  }

  const files: AttachmentBytes[] = [];
  let bytes = 0;

  for (const file of returned as AttachmentBytes[]) {
    const accepted = acceptedFile({ file, maxSide, heldBytes: bytes });

    if (!accepted) throw notFitted({ maxSide });

    bytes += accepted.bytes.byteLength;
    files.push(accepted);
  }

  // The fitter's own text, kept as a fact a client may show: one clean line, never more than a fact holds.
  const account = typeof fitted?.account === 'string' ? escapedLine(fitted.account).trim() : '';

  return { files, ...(account && { account: account.slice(0, MAX_FACT_TEXT_CHARS) }) };
}

/**
 * Asks `fitter` for the files that replace `file`, within `FIT_TIMEOUT_MS` and the caller's
 * `signal`. The call is raced against both, so a fitter that ignores its signal and never settles
 * cannot hold the ingest: the race ends with the reason that aborted it.
 */
async function fitWithin(params: {
  fitter: AttachmentFitter;
  file: AttachmentBytes;
  maxImageSide: number;
  signal?: AbortSignal | undefined;
}): Promise<FittedFiles | undefined> {
  const { fitter, file, maxImageSide, signal } = params;
  const deadline = AbortSignal.any([
    ...(signal ? [signal] : []),
    AbortSignal.timeout(FIT_TIMEOUT_MS),
  ]);
  const stopped = new Promise<never>((_, reject) => {
    deadline.addEventListener(
      'abort',
      () => {
        const reason: unknown = deadline.reason;

        reject(
          reason instanceof Error
            ? reason
            : new AttachmentError({ reason: 'unavailable', message: 'The fitter was stopped.' }),
        );
      },
      { once: true },
    );
  });

  // The call starts inside a promise, so a fitter that throws before its first await rejects it
  // instead of this function, and the race below attaches its handler to `stopped` in the same
  // synchronous step: a deadline that fires later is never an unhandled rejection.
  const fitting = Promise.resolve().then(() =>
    fitter.fit({ file, maxImageSide, signal: deadline }),
  );

  return Promise.race([fitting, stopped]);
}

/**
 * What an ingest fits images with: the run's fitters and the limit of the model in use, read at
 * the call so a model switch applies. `undefined` (nothing is fitted, an image past the limit is
 * refused as before) when the run has no fitters or the model states no limit.
 */
export function imageFitOf(params: {
  fitters: AttachmentFitters | undefined;
  limits: NativeLimits | undefined;
}): ImageFit | undefined {
  const { fitters, limits } = params;
  const maxImageSide = limits?.maxImageSide;

  return fitters && maxImageSide !== undefined ? { fitters, maxImageSide } : undefined;
}

/**
 * The files an input becomes when the model in use takes images up to `fit.maxImageSide`: the
 * input itself when it is not an image past that, or what the run's fitter for its media type
 * makes of it. An image past the limit with no fitter is returned as it is, for its attachment
 * type to refuse or keep, as it always did. Every file a fitter returns is copied and held to what
 * it was asked for: an image whose header names its media type, within the limit, with a valid name,
 * at most `MAX_FITTED_FILES` files and no more bytes than a message may hold.
 *
 * @throws AttachmentError `invalid_attachment` when a fitter was asked and could not fit the image
 * (it failed, took too long or returned what does not fit, whatever error it threw); the signal's
 * reason on abort.
 */
export async function fitImage(params: {
  fit: ImageFit | undefined;
  file: AttachmentBytes;
  signal?: AbortSignal | undefined;
}): Promise<FittedInput> {
  const { fit, file, signal } = params;
  const fitter = fit?.fitters.find(file.mediaType);

  if (!fit || !fitter || !pastSide({ file, maxSide: fit.maxImageSide })) return { files: [file] };

  signal?.throwIfAborted();

  try {
    const fitted = await fitWithin({ fitter, file, maxImageSide: fit.maxImageSide, signal });

    return checkedFitted({ fitted, maxSide: fit.maxImageSide });
  } catch (caughtError) {
    // An abort of the caller is its own, not a refusal of the image.
    signal?.throwIfAborted();

    // Whatever the fitter threw, even an AttachmentError of its own, the caller sees one failure.
    throw notFitted({ maxSide: fit.maxImageSide, cause: caughtError });
  }
}
