import { request } from 'node:http';
import { ANSWER_TIMEOUT_MS } from './raw-request.constants.js';

/**
 * Sends one request to 127.0.0.1 with exactly the method, target and headers given and reads the
 * whole answer. `headers` is a flat name, value list so a header can be sent twice, and node does
 * not add a Host of its own when one is in the list; the target is sent as written, so an
 * absolute-form or odd one reaches the server. Tests only.
 */
export function sendRaw(params: {
  port: number;
  method: string;
  target: string;
  headers?: string[];
  body?: string | undefined;
}): Promise<{
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}> {
  const { port, method, target, headers = [], body } = params;

  return new Promise((resolve, reject) => {
    const outgoing = request(
      { host: '127.0.0.1', port, method, path: target, headers },
      (incoming) => {
        const chunks: Buffer[] = [];

        incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
        incoming.on('end', () => {
          resolve({
            status: incoming.statusCode ?? 0,
            headers: incoming.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
        incoming.on('error', reject);
      },
    );

    outgoing.on('error', reject);
    // A request that gets no answer fails the test at once instead of hanging until its timeout.
    outgoing.setTimeout(ANSWER_TIMEOUT_MS, () => {
      outgoing.destroy(new Error('No answer from the server'));
    });
    outgoing.end(body);
  });
}
