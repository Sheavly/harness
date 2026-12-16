import type { IncomingMessage, ServerResponse } from 'node:http';

/**
 * Sends `100 Continue` when the request asked for it (`Expect: 100-continue`), so the client sends
 * its body. Called only once a request has passed its checks and is about to be read: a client
 * that is going to be refused is never told to go ahead. The server must listen for
 * `checkContinue` (Node then sends nothing by itself); without that listener Node has sent it
 * already, and this would send it twice.
 */
export function acknowledgeExpect(params: {
  request: IncomingMessage;
  response: ServerResponse;
}): void {
  const { request, response } = params;

  if (request.headers.expect?.toLowerCase() === '100-continue') response.writeContinue();
}
