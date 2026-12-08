import type { FormatReason } from '../store/format.types.js';
import { StoreError } from './store.errors.js';

/**
 * A conversation was refused, or could not be made current, because of the form it is stored in
 * (`format` says why). It is a `StoreError` (`failed`, not `damaged`), so every caller that handles
 * a failing store handles it. The message is one line a person can read and act on: it names the
 * conversation by id and never a path or anything the conversation holds; `cause` keeps the error
 * behind it for the log.
 */
export class ConversationFormatError extends StoreError {
  override name = 'ConversationFormatError';
  readonly format: FormatReason;

  constructor(params: { format: FormatReason; message: string; cause?: unknown }) {
    const { format, message, cause } = params;

    super({ reason: 'failed', message, cause });
    this.format = format;
  }
}
