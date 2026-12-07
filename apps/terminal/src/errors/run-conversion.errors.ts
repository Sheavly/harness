import type { RunConversionReason } from '../replay/legacy-stream/legacy-stream.types.js';

/**
 * A workbook run saved with the old stream cannot be turned into channels. `reason` is a label from
 * a closed list, so it can be told without showing anything the run holds; `cause` may name a
 * file and is never shown.
 */
export class RunConversionError extends Error {
  override name = 'RunConversionError';
  readonly reason: RunConversionReason;

  constructor(params: { reason: RunConversionReason; cause?: unknown }) {
    super(
      `A run saved with the old stream cannot be converted: ${params.reason}`,
      params.cause === undefined ? undefined : { cause: params.cause },
    );
    this.reason = params.reason;
  }
}
