import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

type Recorded = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  rawHeaders: string[];
  /** The body bytes received so far; it grows while a request streams. */
  chunks: Buffer[];
  /** Whether the whole request arrived. */
  complete: boolean;
  /** Whether the connection was cut before the request arrived whole or the answer was done. */
  aborted: boolean;
};

type Handler = (context: {
  request: IncomingMessage;
  response: ServerResponse;
  record: Recorded;
}) => void;

/**
 * A backend on 127.0.0.1 that records every request it gets (method, path, headers, body, and
 * whether the request arrived whole) and answers 401 to any private path without
 * `Bearer <token>`, like the real one. Its default answer is a small JSON body; a test replaces it
 * with `handle` to stream, stall, redirect or send hostile headers. Tests only.
 */
export async function startRecordingBackend(params: { token: string }) {
  const requests: Recorded[] = [];
  let handler: Handler = ({ response, record }) => {
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ ok: true, url: record.url }));
  };
  const server = createServer((request, response) => {
    const record: Recorded = {
      method: request.method ?? '',
      url: request.url ?? '',
      headers: request.headers,
      rawHeaders: request.rawHeaders,
      chunks: [],
      complete: false,
      aborted: false,
    };

    requests.push(record);
    request.on('data', (chunk: Buffer) => record.chunks.push(chunk));
    request.on('end', () => {
      record.complete = true;
    });
    request.on('close', () => {
      if (!request.complete) record.aborted = true;
    });
    response.on('close', () => {
      if (!response.writableFinished) record.aborted = true;
    });

    if (request.url !== '/health' && request.headers.authorization !== `Bearer ${params.token}`) {
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end('{"error":{"code":"unauthorized"}}');

      return;
    }

    handler({ request, response, record });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  return {
    port: (server.address() as AddressInfo).port,
    requests,
    /** Replaces the answer to every request from now on. */
    handle: (next: Handler) => {
      handler = next;
    },
    bodyOf: (record: Recorded) => Buffer.concat(record.chunks),
    close: async () => {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
