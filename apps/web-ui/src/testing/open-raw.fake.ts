import { request, type ClientRequest, type IncomingMessage } from 'node:http';

/**
 * Starts a request to 127.0.0.1 and hands it back open: the caller writes the body in pieces, ends
 * it or destroys it, and the answer arrives as a stream through `response` (which rejects if the
 * connection fails first). `headers` is a flat name, value list, as for `sendRaw`. Tests only.
 */
export function openRaw(params: {
  port: number;
  method: string;
  target: string;
  headers: string[];
}): { request: ClientRequest; response: Promise<IncomingMessage> } {
  const { port, method, target, headers } = params;
  const outgoing = request({ host: '127.0.0.1', port, method, path: target, headers });
  const response = new Promise<IncomingMessage>((resolve, reject) => {
    outgoing.once('response', resolve);
    outgoing.once('error', reject);
  });

  // A test that drops the request on purpose never reads the answer: the reset that follows is the
  // one failure expected, and it must not surface as an unhandled rejection.
  response.catch((caughtError: unknown) => {
    const code = (caughtError as NodeJS.ErrnoException).code;

    if (code !== 'ECONNRESET' && code !== 'EPIPE') throw caughtError;
  });

  return { request: outgoing, response };
}
