import type { ServerResponse } from 'node:http';
import { securityHeaders } from '../security-headers/security-headers.utils.js';
import {
  FORBIDDEN_BODY,
  FORBIDDEN_STATUS,
  NOT_FOUND_BODY,
  NOT_FOUND_STATUS,
  REFUSAL_CONNECTION,
  REFUSAL_CONTENT_TYPE,
} from './refusal.constants.js';

/**
 * Answers a refused request with the one fixed 403 and ends the response. Nothing of the request
 * goes into it; it carries the security headers like every gateway response.
 */
export function sendForbidden(params: { response: ServerResponse }): void {
  const { response } = params;

  response.writeHead(FORBIDDEN_STATUS, {
    ...securityHeaders(),
    'content-type': REFUSAL_CONTENT_TYPE,
    'content-length': Buffer.byteLength(FORBIDDEN_BODY),
    connection: REFUSAL_CONNECTION,
  });
  response.end(FORBIDDEN_BODY);
}

/**
 * Answers a request that passed the checks but names nothing the gateway serves with the one
 * fixed 404. It never says which part was missing or why.
 */
export function sendNotFound(params: { response: ServerResponse }): void {
  const { response } = params;

  response.writeHead(NOT_FOUND_STATUS, {
    ...securityHeaders(),
    'content-type': REFUSAL_CONTENT_TYPE,
    'content-length': Buffer.byteLength(NOT_FOUND_BODY),
  });
  response.end(NOT_FOUND_BODY);
}
