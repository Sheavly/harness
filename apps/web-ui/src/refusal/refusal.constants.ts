/** The status of every refused request. */
export const FORBIDDEN_STATUS = 403;

/**
 * The body of every refused request: it names no cause and echoes nothing of the request, so a
 * refusal tells a caller nothing about which check it failed.
 */
export const FORBIDDEN_BODY = '{"error":{"code":"forbidden"}}';

/** The type of the refusal body. */
export const REFUSAL_CONTENT_TYPE = 'application/json; charset=utf-8';

/** The connection is closed after a refusal, so no unread body or pipelined request is parsed. */
export const REFUSAL_CONNECTION = 'close';
