/**
 * An upload the user stopped (Ctrl+C, `/stop`) before the backend answered it. The chat says so
 * as the reason the file was not staged; nothing was staged, and what the backend already kept of
 * it stays with the conversation until it is deleted.
 */
export class UploadCancelledError extends Error {
  override name = 'UploadCancelledError';

  constructor() {
    super('the upload was cancelled');
  }
}
