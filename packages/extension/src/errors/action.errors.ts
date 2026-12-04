import type { ActionFailure } from '../action/action.types.js';

/**
 * A call to an extension's action failed. `reason` says how: no such extension or action
 * (`unknown_extension`, `unknown_action`), a body that does not match the action's request schema
 * (`invalid_request`, the only reason whose `message` is written for the caller), or a failure of
 * the action itself that the caller is told nothing of: the handler threw (`failed`), answered off
 * its schema or with something that is not JSON (`invalid_response`), ran past its time (`timeout`),
 * or the caller went away (`aborted`). The `extension` and `action` are as the caller wrote them,
 * so a transport must not echo them; the message of every reason but `invalid_request` may name
 * them only when they are valid names. The detail of a failure is in `cause` and for a log.
 */
export class ExtensionActionError extends Error {
  override name = 'ExtensionActionError';
  readonly reason: ActionFailure;
  readonly extension: string;
  readonly action: string;

  constructor(params: {
    reason: ActionFailure;
    extension: string;
    action: string;
    message: string;
    cause?: unknown;
  }) {
    const { reason, extension, action, message, cause } = params;

    super(message, { cause });
    this.reason = reason;
    this.extension = extension;
    this.action = action;
  }
}
