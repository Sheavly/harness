import { HTTPException } from 'hono/http-exception';
import { UPLOAD_INTERRUPTED_MESSAGE } from './attachment.constants.js';

/** The refusal of a body over `maxBytes`, answered as `payload_too_large`. */
function tooLarge(maxBytes: number): HTTPException {
  return new HTTPException(413, { message: `The body is over ${String(maxBytes)} bytes` });
}

/**
 * Refuses a request that says, in `Content-Length`, that its body is over `maxBytes`: before a byte
 * of it is read, and before the upload waits for a turn in the host. A body that lies about its
 * length, or declares none, is held to the same bound while it is read (`readBoundedBody`).
 *
 * @throws HTTPException 413.
 */
export function refuseDeclaredOver(params: { request: Request; maxBytes: number }): void {
  const { request, maxBytes } = params;
  const declared = Number(request.headers.get('content-length'));

  if (declared > maxBytes) throw tooLarge(maxBytes);
}

/**
 * The body of `request`, read to its end and never past `maxBytes`: the moment the bytes read
 * outgrow it the rest is not read, the connection's body is cancelled, and the request is refused
 * (413), so a client cannot make the server hold more than the bound however much it sends. A body
 * that breaks off (the client went away) is refused as interrupted (400) with the cause kept.
 *
 * @throws HTTPException 413 over the bound, 400 for a body that broke off.
 */
export async function readBoundedBody(params: {
  request: Request;
  maxBytes: number;
}): Promise<Uint8Array> {
  const { request, maxBytes } = params;

  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const chunk = await readChunk(reader);

    if (chunk.done) break;

    total += chunk.value.byteLength;

    if (total > maxBytes) {
      await reader.cancel();

      throw tooLarge(maxBytes);
    }

    chunks.push(chunk.value);
  }

  return Buffer.concat(chunks, total);
}

/** The next chunk of `reader`; a read that fails is a body that broke off. */
async function readChunk(
  reader: ReadableStreamDefaultReader<Uint8Array>,
): Promise<Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']>>> {
  try {
    return await reader.read();
  } catch (caughtError) {
    throw new HTTPException(400, { message: UPLOAD_INTERRUPTED_MESSAGE, cause: caughtError });
  }
}
