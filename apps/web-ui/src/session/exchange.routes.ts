import type { IncomingMessage, ServerResponse } from 'node:http';
import { isJsonContentType } from '../http-headers/content-type.utils.js';
import { sendFixed } from '../refusal/refusal.helper.js';
import { securityHeaders } from '../security-headers/security-headers.utils.js';
import { parseExchangeBody } from './exchange-body.validator.js';
import { readLimitedBody } from './read-body.helper.js';
import { expiredSessionCookie, sessionCookie } from './session-cookie.utils.js';
import { MAX_EXCHANGE_BODY_BYTES, NO_CONTENT_STATUS } from './session.constants.js';
import type { SessionStore } from './session.service.js';

/**
 * `POST /session`: trades the one-time code in the body for the session cookie. Whatever is
 * wrong (content type, size, shape, a guessed, spent or expired code) gets the same fixed 403.
 */
export async function handleLogin(params: {
  request: IncomingMessage;
  response: ServerResponse;
  store: SessionStore;
}): Promise<void> {
  const { request, response, store } = params;
  const text = isJsonContentType({ contentType: request.headers['content-type'] ?? '' })
    ? await readLimitedBody({ request, limit: MAX_EXCHANGE_BODY_BYTES })
    : undefined;
  const code = text === undefined ? undefined : parseExchangeBody({ text });
  const sessionKey = code === undefined ? undefined : store.exchange({ code });

  if (sessionKey === undefined) {
    sendFixed({ response, answer: 'forbidden' });

    return;
  }

  response.writeHead(NO_CONTENT_STATUS, {
    ...securityHeaders(),
    'set-cookie': sessionCookie({ key: sessionKey }),
  });
  response.end();
}

/** `DELETE /session`: ends the session the request already proved it has, and expires its cookie. */
export function handleLogout(params: {
  response: ServerResponse;
  store: SessionStore;
  sessionKey: string;
}): void {
  const { response, store, sessionKey } = params;

  store.end({ sessionKey });
  response.writeHead(NO_CONTENT_STATUS, {
    ...securityHeaders(),
    'set-cookie': expiredSessionCookie(),
  });
  response.end();
}
