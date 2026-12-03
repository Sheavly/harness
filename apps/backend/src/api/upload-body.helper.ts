import { HTTPException } from 'hono/http-exception';
import { UPLOAD_INTERRUPTED_MESSAGE, UPLOAD_TIMEOUT_MESSAGE } from './attachment.constants.js';

type Chunk = Awaited<ReturnType<ReadableStreamDefaultReader<Uint8Array>['read']>>;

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
 * The size a body will have when its `Content-Length` can be trusted to size a buffer: a whole
 * number within the bound. Anything else (none, as for a chunked body, or a lie) is not, and the
 * body is gathered chunk by chunk instead. Still only a size to reserve: the bytes read are
 * counted against `maxBytes` as they come.
 */
function declaredSize(params: { request: Request; maxBytes: number }): number | undefined {
  const header = params.request.headers.get('content-length');
  const declared = header === null || header.trim() === '' ? Number.NaN : Number(header);

  return Number.isSafeInteger(declared) && declared > 0 && declared <= params.maxBytes
    ? declared
    : undefined;
}

/**
 * Gathers the chunks of a body into one buffer: into one reserved up front when its size is
 * declared (so the file is held once, not as chunks and then again as a copy), else as chunks
 * joined at the end.
 */
function bodyGatherer(declared: number | undefined) {
  const reserved = declared === undefined ? undefined : Buffer.allocUnsafe(declared);
  const chunks: Uint8Array[] = [];
  let total = 0;

  return {
    get total() {
      return total;
    },
    add(chunk: Uint8Array): void {
      if (reserved && chunks.length === 0 && total + chunk.byteLength <= reserved.byteLength) {
        reserved.set(chunk, total);
      } else {
        // A body longer than it declared: what was reserved so far joins the chunks.
        if (reserved && chunks.length === 0) chunks.push(reserved.subarray(0, total));

        chunks.push(chunk);
      }

      total += chunk.byteLength;
    },
    done(): Uint8Array {
      if (chunks.length > 0) return Buffer.concat(chunks, total);
      if (!reserved) return new Uint8Array(0);

      // A body shorter than it declared is copied out, so the unused reserve is not kept.
      return total === reserved.byteLength ? reserved : Buffer.from(reserved.subarray(0, total));
    },
  };
}

/**
 * The next chunk of `reader`, or a refusal: a read that fails is a body that broke off (400), no
 * byte for `idleMs` is `request_timeout` (408), and `signal` aborting (the request went away, or
 * its deadline passed) rejects with its reason, for the caller to tell which. The wait for a chunk
 * is what is raced, so a stalled socket is not waited on.
 */
async function readChunk(params: {
  reader: ReadableStreamDefaultReader<Uint8Array>;
  idleMs: number;
  signal: AbortSignal;
}): Promise<Chunk> {
  const { reader, idleMs, signal } = params;
  const interruption = Promise.withResolvers<never>();
  const idle = setTimeout(
    () => interruption.reject(new HTTPException(408, { message: UPLOAD_TIMEOUT_MESSAGE })),
    idleMs,
  );
  const onAbort = () => interruption.reject(signal.reason);

  if (signal.aborted) onAbort();

  signal.addEventListener('abort', onAbort, { once: true });

  try {
    return await Promise.race([reader.read(), interruption.promise]);
  } catch (caughtError) {
    if (caughtError instanceof HTTPException || signal.aborted) throw caughtError;

    throw new HTTPException(400, { message: UPLOAD_INTERRUPTED_MESSAGE, cause: caughtError });
  } finally {
    clearTimeout(idle);
    signal.removeEventListener('abort', onAbort);
  }
}

/**
 * The body of `request`, read to its end and never past `maxBytes`: the moment the bytes read
 * outgrow it the rest is not read, the connection's body is cancelled, and the request is refused
 * (413), so a client cannot make the server hold more than the bound however much it sends. A body
 * that breaks off (the client went away) is refused as interrupted (400) with the cause kept; one
 * that sends no byte for `idleMs` is refused as `request_timeout` (408), and `signal` aborting
 * ends the read with the signal's reason. Whatever ends the read early, the rest of the body is
 * not read and the connection's body is cancelled.
 *
 * @throws HTTPException 413 over the bound, 400 for a body that broke off, 408 for an idle one.
 */
export async function readBoundedBody(params: {
  request: Request;
  maxBytes: number;
  idleMs: number;
  signal: AbortSignal;
}): Promise<Uint8Array> {
  const { request, maxBytes, idleMs, signal } = params;

  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const gathered = bodyGatherer(declaredSize({ request, maxBytes }));

  try {
    for (;;) {
      const chunk = await readChunk({ reader, idleMs, signal });

      if (chunk.done) break;

      if (gathered.total + chunk.value.byteLength > maxBytes) throw tooLarge(maxBytes);

      gathered.add(chunk.value);
    }
  } catch (caughtError) {
    // A body that already broke off is errored, and cancelling it rejects: the refusal to throw is
    // the one above, whatever the cancel says.
    await Promise.allSettled([reader.cancel()]);

    throw caughtError;
  }

  return gathered.done();
}
