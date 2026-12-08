import { MAX_FACT_TEXT_CHARS } from '@sheavly/protocol/attachment/attachment.constants';
import { AttachmentError } from '../errors/attachment.errors.js';
import { MAX_FITTED_FILES } from './attachment.constants.js';
import type { AttachmentBytes, FittedFiles, FittedInput, ImageFit } from './attachment.types.js';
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

/** What the fitter returned, checked: a few files, each within what the model takes. */
function checkedFitted(params: { fitted: FittedFiles | undefined; maxSide: number }): FittedFiles {
  const { fitted, maxSide } = params;

  if (!fitted || fitted.files.length === 0 || fitted.files.length > MAX_FITTED_FILES) {
    throw notFitted({ maxSide });
  }

  // The fitter is extension code: what it returns is held to the limit it was given, not trusted.
  if (fitted.files.some((file) => pastSide({ file, maxSide }))) throw notFitted({ maxSide });

  return fitted;
}

/**
 * The files an input becomes when the model in use takes images up to `fit.maxImageSide`: the
 * input itself when it is not an image past that, or what the run's fitter for its media type
 * makes of it. An image past the limit with no fitter is returned as it is, for its attachment
 * type to refuse or keep, as it always did. A fitter that cannot fit the image, returns more files
 * than `MAX_FITTED_FILES`, or returns one still past the limit refuses it.
 *
 * @throws AttachmentError `invalid_attachment` when a fitter was asked and could not fit the image;
 * the signal's reason on abort.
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
    const fitted = await fitter.fit({
      file,
      maxImageSide: fit.maxImageSide,
      signal: signal ?? new AbortController().signal,
    });
    const checked = checkedFitted({ fitted, maxSide: fit.maxImageSide });

    return { files: checked.files, account: checked.account.slice(0, MAX_FACT_TEXT_CHARS) };
  } catch (caughtError) {
    if (signal?.aborted || caughtError instanceof AttachmentError) throw caughtError;

    // A fitter may throw anything on hostile bytes; the caller sees one failure.
    throw notFitted({ maxSide: fit.maxImageSide, cause: caughtError });
  }
}
