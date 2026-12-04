import { AnswerTooLargeError } from '../errors/client.errors.js';

/**
 * The body of `response` as bytes, read up to `maxBytes`. A `content-length` over the cap fails
 * before a byte is read, and a body that outgrows it (no length, or a lying one) is cancelled the
 * moment it does, so the sender is not read from any more. Both throw `AnswerTooLargeError`.
 */
export async function readBoundedBytes(params: {
  response: Response;
  route: string;
  maxBytes: number;
}): Promise<Uint8Array> {
  const { response, route, maxBytes } = params;
  const tooLarge = new AnswerTooLargeError({ route, maxBytes });
  const declared = Number(response.headers.get('content-length'));

  if (declared > maxBytes) {
    await response.body?.cancel();

    throw tooLarge;
  }

  if (!response.body) return new Uint8Array(0);

  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  for (;;) {
    const chunk = await reader.read();

    if (chunk.done) break;

    total += chunk.value.byteLength;

    if (total > maxBytes) {
      await reader.cancel();

      throw tooLarge;
    }

    chunks.push(chunk.value);
  }

  const whole = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    whole.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return whole;
}

/** The body of `response` as text, read up to `maxBytes` (see `readBoundedBytes`). */
export async function readBoundedText(params: {
  response: Response;
  route: string;
  maxBytes: number;
}): Promise<string> {
  return new TextDecoder().decode(await readBoundedBytes(params));
}
