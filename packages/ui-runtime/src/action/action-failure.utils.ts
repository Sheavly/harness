import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import {
  ACTION_FAILED_MESSAGE,
  ACTION_NOT_AVAILABLE_MESSAGE,
  BAD_REQUEST_STATUS,
  FIELD_ISSUE_PATTERN,
  INVALID_INPUT_MESSAGE,
  ISSUE_SEPARATOR_PATTERN,
  MAX_ISSUE_INPUT_CHARS,
  MAX_ISSUES_READ,
  NOT_FOUND_STATUS,
} from './action.constants.js';
import type { DispatchFailure } from './dispatch.types.js';

/**
 * An own DATA property of a rejection, which is all the runtime reads of it: an accessor is never
 * run, so a getter that throws or lies cannot reach the runtime, and what a prototype holds is not
 * the rejection's own say. The client's `RefusedError` keeps `status` and `message` as own data.
 */
function ownDataOf(params: { thrown: unknown; key: string }): unknown {
  const { thrown, key } = params;

  return isRecord(thrown) ? Object.getOwnPropertyDescriptor(thrown, key)?.value : undefined;
}

/** What a rejection of the port says its status is: a whole number, else "no status". */
function statusOf(thrown: unknown): number | undefined {
  const status = ownDataOf({ thrown, key: 'status' });

  return typeof status === 'number' && Number.isInteger(status) ? status : undefined;
}

/** The text of a rejection, bounded, or nothing for one that has none. */
function messageOf(thrown: unknown): string {
  const message = ownDataOf({ thrown, key: 'message' });

  return typeof message === 'string' ? message.slice(0, MAX_ISSUE_INPUT_CHARS) : '';
}

/**
 * The fields a 400's message names, in the order it names them. The message is the extension's
 * issues as one line (`values.title: ...; values.count: ...`): it is read for the field names that
 * are fields of this form and for nothing else, so what the server wrote never reaches a screen.
 * A `; ` inside an issue's own text can split it wrongly, which costs a missed field, never a wrong
 * one.
 */
function fieldsNamedBy(params: { message: string; fieldNames: readonly string[] }): string[] {
  const { message, fieldNames } = params;
  const named = new Set<string>();

  for (const issue of message.split(ISSUE_SEPARATOR_PATTERN).slice(0, MAX_ISSUES_READ)) {
    const field = FIELD_ISSUE_PATTERN.exec(issue)?.[1];

    if (field !== undefined && fieldNames.includes(field)) named.add(field);
  }

  return [...named];
}

/**
 * What a rejection of the port means for the component (spec: 400 maps onto fields by name where
 * they match and is `invalid input` otherwise, 404 is `action not available`, anything else is
 * `action failed`). Only a 400's message is read and only for field names; every text the user
 * sees is one of the fixed ones. `fieldNames` is the form's, or `undefined` for a component with no
 * fields.
 */
export function failureOf(params: {
  thrown: unknown;
  fieldNames: readonly string[] | undefined;
}): DispatchFailure {
  try {
    return readFailure(params);
  } catch (caughtError) {
    // A rejection whose own properties cannot be read (a proxy whose trap throws, a revoked one)
    // says nothing: it is a failed action, and the throw is handed back so the runtime counts it.
    return { message: ACTION_FAILED_MESSAGE, fieldErrors: {}, unreadable: { thrown: caughtError } };
  }
}

function readFailure(params: {
  thrown: unknown;
  fieldNames: readonly string[] | undefined;
}): DispatchFailure {
  const { thrown, fieldNames } = params;
  const status = statusOf(thrown);

  if (status === NOT_FOUND_STATUS) {
    return { message: ACTION_NOT_AVAILABLE_MESSAGE, fieldErrors: {} };
  }

  if (status !== BAD_REQUEST_STATUS) return { message: ACTION_FAILED_MESSAGE, fieldErrors: {} };

  // Own properties by construction: a field named like an Object.prototype member keeps its error.
  const fieldErrors = Object.fromEntries(
    fieldsNamedBy({ message: messageOf(thrown), fieldNames: fieldNames ?? [] }).map((field) => [
      field,
      INVALID_INPUT_MESSAGE,
    ]),
  );

  return { message: INVALID_INPUT_MESSAGE, fieldErrors };
}
