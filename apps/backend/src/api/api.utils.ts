import { HTTPException } from 'hono/http-exception';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { ExtensionActionError } from '@sheavly/extension/errors/action.errors';
import { ConversationsError } from '@sheavly/host/errors/conversations.errors';
import { SubscriptionError } from '@sheavly/host/errors/subscription.errors';
import { ApprovalRequestError } from '@sheavly/runtime/errors/approvals.errors';
import { SessionError } from '@sheavly/runtime/errors/sessions.errors';
import { API_ROUTES } from '@sheavly/protocol/api/api.constants';
import type { RouteName } from '@sheavly/protocol/api/api.types';
import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';
import { SetupError } from '../errors/setup.errors.js';
import { INTERNAL_FAILURE } from './api.constants.js';
import type { ApiFailure } from './api.types.js';

/** Each way a call on the live conversations fails, as the API answers it. */
const CONVERSATION_FAILURES: Record<ConversationsError['reason'], (message: string) => ApiFailure> =
  {
    not_found: (message) => ({ status: 404, code: 'not_found', message }),
    unknown_skill: (message) => ({ status: 422, code: 'unknown_skill', message }),
    unknown_model: (message) => ({ status: 422, code: 'unknown_model', message }),
    storage_failed: (message) => ({ status: 507, code: 'storage_failed', message }),
    // Not a server fault and not a bad request: the user has not set the backend up yet.
    not_set_up: (message) => ({ status: 409, code: 'not_set_up', message }),
    // The prompt cannot wait in the queue (skills picked as parts, too long, a full queue).
    cannot_queue: (message) => ({ status: 409, code: 'cannot_queue', message }),
    // The node exists and is over: not `not_found`, which says it never was, in this conversation.
    node_ended: (message) => ({ status: 409, code: 'node_ended', message }),
    // A stored conversation that is live, being reopened or being closed is not deleted or renamed
    // as stored: its keeper still writes it.
    conversation_live: (message) => ({ status: 409, code: 'conversation_live', message }),
    // A command the node's kind cannot take (cancel an extension's node, message a command).
    bad_request: (message) => ({ status: 400, code: 'bad_request', message }),
    // The host holds as many uploads as it takes: nothing was read, and asking again shortly works.
    busy: (message) => ({ status: 503, code: 'busy', message }),
  };

/**
 * Each way a subscription is refused. A request the channel cannot be asked for is the caller's
 * to fix; a cursor the log does not hold is a request that was understood and cannot be served,
 * so a client asks again from `start` or a tail; a conversation that serves as many as it may is
 * `429`, and a client asks again when one has ended.
 */
const SUBSCRIPTION_FAILURES: Record<SubscriptionError['reason'], (message: string) => ApiFailure> =
  {
    bad_request: (message) => ({ status: 400, code: 'bad_request', message }),
    cursor_out_of_range: (message) => ({ status: 422, code: 'cursor_out_of_range', message }),
    too_many_subscriptions: (message) => ({
      status: 429,
      code: 'too_many_subscriptions',
      message,
    }),
  };

/**
 * Each way a setup call fails. What was sent is the caller's to fix (`bad_request`, not a plain
 * 400 of the body's shape: the body parsed, its meaning is what's wrong); a key where the backend
 * takes none is `forbidden`.
 */
const SETUP_FAILURES: Record<SetupError['reason'], (message: string) => ApiFailure> = {
  not_found: (message) => ({ status: 404, code: 'not_found', message }),
  invalid: (message) => ({ status: 422, code: 'bad_request', message }),
  forbidden: (message) => ({ status: 403, code: 'forbidden', message }),
};

/**
 * Each way an attachment is refused, one code each so a client tells them apart by `code`:
 * a reference that is not this conversation's is `not_found` (404, the same answer as one that never
 * was); a media type no attachment type takes is `unsupported_type` (415); bytes that are not the
 * type they claim, or a message with too many files or too much data, `invalid_attachment` (422);
 * a conversation that holds as much as it may is `quota_exceeded` (507: the server has no room, the
 * request itself is fine, and no smaller retry helps until files go; `413` stays for a request body
 * that is too large); storage that fails is `storage_failed` (507, the code a failed conversation
 * store already has). A fault's message is fixed text: the cause is in the server's log.
 */
const ATTACHMENT_FAILURES: Record<AttachmentError['reason'], (message: string) => ApiFailure> = {
  not_found: (message) => ({ status: 404, code: 'not_found', message }),
  unsupported_type: (message) => ({ status: 415, code: 'unsupported_type', message }),
  invalid_attachment: (message) => ({ status: 422, code: 'invalid_attachment', message }),
  quota_exceeded: (message) => ({ status: 507, code: 'quota_exceeded', message }),
  unavailable: () => ({
    status: 507,
    code: 'storage_failed',
    message: 'The attachment could not be stored or read; see the server log',
  }),
};

/**
 * Each way a call to an extension's action fails. A name nothing is served under is `not_found`
 * (the message names a name only when it is a valid one) and a body the action's schema refuses is
 * `bad_request`, as a built-in route's is, with the schema's own issues. What the action itself
 * did wrong (it threw, answered off its schema or with something that is not JSON, ran past its
 * time) is `internal` with the fixed message of every other server failure: the extension's text
 * and cause are never sent, and `onError` logs them. A caller that went away is told nothing it
 * will read.
 */
const ACTION_FAILURES: Record<ExtensionActionError['reason'], (message: string) => ApiFailure> = {
  unknown_extension: (message) => ({ status: 404, code: 'not_found', message }),
  unknown_action: (message) => ({ status: 404, code: 'not_found', message }),
  invalid_request: (message) => ({ status: 400, code: 'bad_request', message }),
  aborted: (message) => ({ status: 400, code: 'bad_request', message }),
  invalid_response: () => INTERNAL_FAILURE,
  failed: () => INTERNAL_FAILURE,
  timeout: () => INTERNAL_FAILURE,
};

/** The answer for an error of a domain's own error class, or `undefined` for any other. */
function domainFailure(error: unknown): ApiFailure | undefined {
  if (error instanceof ConversationsError) {
    return CONVERSATION_FAILURES[error.reason](error.message);
  }

  if (error instanceof SubscriptionError) {
    return SUBSCRIPTION_FAILURES[error.reason](error.message);
  }

  // Its message says what to do next and holds no path or stored text: it is written for a person
  // (a storage fault's is replaced by a fixed one above).
  if (error instanceof AttachmentError) return ATTACHMENT_FAILURES[error.reason](error.message);

  if (error instanceof SetupError) return SETUP_FAILURES[error.reason](error.message);

  if (error instanceof ExtensionActionError) return ACTION_FAILURES[error.reason](error.message);

  return undefined;
}

/** The answer for an `HTTPException` the guards and body readers throw; any other status is a bad request. */
function httpFailure(error: HTTPException): ApiFailure {
  if (error.status === 401) {
    return { status: 401, code: 'unauthorized', message: 'A valid bearer token is required' };
  }

  // The request's host or origin is not one this server answers (`refusalOf`).
  if (error.status === 403) return { status: 403, code: 'forbidden', message: error.message };

  // An upload whose body stopped coming or took too long (`readBoundedBody`, `withinDeadline`).
  if (error.status === 408) {
    return { status: 408, code: 'request_timeout', message: error.message };
  }

  // A body over what its route reads (`readBoundedBody`, `limitBody`): said before it is parsed.
  if (error.status === 413) {
    return { status: 413, code: 'payload_too_large', message: error.message };
  }

  return { status: 400, code: 'bad_request', message: error.message };
}

/**
 * How the API answers `error`: the caller's mistakes by their protocol code, and anything else
 * as `internal`, without its message (it can hold paths or a provider's reply, never for a client).
 */
export function toApiFailure(error: unknown): ApiFailure {
  if (error instanceof HTTPException) return httpFailure(error);

  const domain = domainFailure(error);

  if (domain) return domain;

  if (error instanceof SessionError && error.reason === 'session_running') {
    return { status: 409, code: 'session_running', message: error.message };
  }

  if (error instanceof SessionError && error.reason === 'session_ended') {
    return { status: 404, code: 'not_found', message: error.message };
  }

  // A decision the request did not offer is the caller's to fix and the approval still waits, so it
  // is not `unknown_approval`, which a UI forgives as "answered elsewhere".
  if (error instanceof ApprovalRequestError && error.reason === 'not_offered') {
    return { status: 400, code: 'bad_request', message: error.message };
  }

  if (error instanceof ApprovalRequestError) {
    return { status: 404, code: 'unknown_approval', message: error.message };
  }

  return INTERNAL_FAILURE;
}

/**
 * Whether a stream sends `entry`: after `lastEventId` (a client resuming, `Last-Event-ID` is the
 * last `seq` it got), and anything at all without one.
 */
export function isAfter(params: { entry: StreamEntry; lastEventId: number | undefined }): boolean {
  const { entry, lastEventId } = params;

  return lastEventId === undefined || entry.seq > lastEventId;
}

/** The `Last-Event-ID` header as an entry's `seq`, or undefined when absent or not a number. */
export function parseLastEventId(header: string | undefined): number | undefined {
  if (header === undefined || !/^\d+$/.test(header.trim())) return undefined;

  return Number(header.trim());
}

/**
 * Every route name of the contract, split by its `public` flag. A route is private unless the
 * contract says `public: true`, so a new route lands behind the bearer check without anyone
 * listing it here.
 */
export function routeNamesByAccess(): { publicNames: RouteName[]; privateNames: RouteName[] } {
  const names = Object.keys(API_ROUTES) as RouteName[];
  const isPublic = (name: RouteName) => 'public' in API_ROUTES[name];

  return {
    publicNames: names.filter((name) => isPublic(name)),
    privateNames: names.filter((name) => !isPublic(name)),
  };
}

/** An OpenAPI path (`/conversations/{id}`) as Hono writes it (`/conversations/:id`). */
export function honoPath(path: string): string {
  return path.replace(/\{(\w+)\}/g, ':$1');
}
