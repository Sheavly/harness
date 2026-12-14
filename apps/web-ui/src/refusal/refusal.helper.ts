import type { ServerResponse } from 'node:http';
import { securityHeaders } from '../security-headers/security-headers.utils.js';
import { FIXED_ANSWERS, REFUSAL_CONNECTION, REFUSAL_CONTENT_TYPE } from './refusal.constants.js';
import type { FixedAnswerName } from './refusal.types.js';

/**
 * Answers with one of the gateway's fixed answers and ends the response, security headers
 * included. It expects no header to have been sent yet: a caller that may be past that point
 * destroys the response instead.
 */
export function sendFixed(params: { response: ServerResponse; answer: FixedAnswerName }): void {
  const { response, answer } = params;
  const { status, body } = FIXED_ANSWERS[answer];

  response.writeHead(status, {
    ...securityHeaders(),
    'content-type': REFUSAL_CONTENT_TYPE,
    'content-length': Buffer.byteLength(body),
    connection: REFUSAL_CONNECTION,
  });
  response.end(body);
}
