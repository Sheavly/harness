import type { IncomingMessage } from 'node:http';

/**
 * The request body as text, or undefined when it is larger than `limit` bytes (declared or
 * actually sent). It stops reading at the limit, so a client cannot make the gateway hold more.
 */
export async function readLimitedBody(params: {
  request: IncomingMessage;
  limit: number;
}): Promise<string | undefined> {
  const { request, limit } = params;
  const declared = Number(request.headers['content-length'] ?? 0);

  if (!Number.isFinite(declared) || declared > limit) return undefined;

  const chunks: Buffer[] = [];
  let received = 0;

  for await (const chunk of request as AsyncIterable<Buffer>) {
    received += chunk.length;

    if (received > limit) return undefined;

    chunks.push(chunk);
  }

  return Buffer.concat(chunks).toString('utf8');
}
