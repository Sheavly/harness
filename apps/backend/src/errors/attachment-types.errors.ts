/**
 * Why a run could not be built: an attachment type an extension contributes cannot join the types
 * of the run (it takes a media type another type already takes, or it is malformed). It names the
 * extension, the type and what is wrong, so a broken extension fails at startup and is the first
 * thing the operator reads, not a surprise on the first upload.
 */
export class AttachmentTypesError extends Error {
  override name = 'AttachmentTypesError';
  /** The extension whose type was refused. */
  readonly extension: string;

  constructor(params: { extension: string; message: string; cause?: unknown }) {
    const { extension, message, cause } = params;

    super(`Extension ${extension}: ${message}`, { cause });
    this.extension = extension;
  }
}

/**
 * Why the run's lifetime signal was aborted when its attachment types could not be built. It is
 * what an extension reads as `signal.reason`, so it carries no cause: the error that names the
 * refused type goes to the caller of the run only.
 */
export class AttachmentTypesFailedAbort extends Error {
  override name = 'AttachmentTypesFailedAbort';

  constructor() {
    super('The run failed while its attachment types were built');
  }
}
