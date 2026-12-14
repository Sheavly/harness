import type { FixedAnswer, FixedAnswerName } from './refusal.types.js';

/**
 * Every answer the gateway makes up itself. Each names no cause beyond its kind and echoes nothing
 * of the request, the backend or its error: a caller learns which kind of thing went wrong and
 * nothing about which check, which path or which backend failure.
 */
export const FIXED_ANSWERS: Record<FixedAnswerName, FixedAnswer> = {
  forbidden: { status: 403, body: '{"error":{"code":"forbidden"}}' },
  not_found: { status: 404, body: '{"error":{"code":"not_found"}}' },
  request_timeout: { status: 408, body: '{"error":{"code":"request_timeout"}}' },
  payload_too_large: { status: 413, body: '{"error":{"code":"payload_too_large"}}' },
  backend_unavailable: { status: 502, body: '{"error":{"code":"backend_unavailable"}}' },
  backend_timeout: { status: 504, body: '{"error":{"code":"backend_timeout"}}' },
  internal: { status: 500, body: '{"error":{"code":"internal"}}' },
};

/** The type of every fixed answer's body. */
export const REFUSAL_CONTENT_TYPE = 'application/json; charset=utf-8';

/**
 * The connection is closed after each fixed answer, so no unread body or pipelined request behind
 * a refused or failed one is parsed as a request of its own.
 */
export const REFUSAL_CONNECTION = 'close';
