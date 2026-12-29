import { fetch } from 'undici';
import type { Response } from 'undici';
import { withAbort } from '@sheavly/tools/web-fetch/abort.helper';
import type { NetworkAccess } from './browser-driver.types.js';
import { DROPPED_REQUEST_HEADERS, DROPPED_RESPONSE_HEADERS } from './driver.constants.js';
import { ResponseLimitError } from './driver.errors.js';
import { asRequestFailure } from './page-failure.utils.js';
import type { HopResponse, HopSend } from './request-flow.types.js';

/** The request headers the browser wants sent, without the ones that are the connection's own. */
function forwardedHeaders(headers: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).filter(
      ([name]) => !DROPPED_REQUEST_HEADERS.includes(name.toLowerCase()),
    ),
  );
}

/** The whole body, or a `ResponseLimitError` as soon as it passes `maxBytes`. */
async function readCapped(params: {
  response: Response;
  maxBytes: number;
  signal: AbortSignal;
}): Promise<Uint8Array> {
  const { response, maxBytes, signal } = params;

  if (!response.body) {
    return new Uint8Array();
  }

  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    for (;;) {
      const chunk = await withAbort({ operation: reader.read(), signal });

      if (chunk.done) {
        break;
      }

      total += chunk.value.byteLength;

      if (total > maxBytes) {
        throw new ResponseLimitError();
      }

      chunks.push(chunk.value);
    }
  } finally {
    await reader.cancel().catch((caughtError: unknown) => caughtError);
    reader.releaseLock();
  }

  return Buffer.concat(chunks);
}

/** `fetchOnce` for a page's own request: a failure that is the page's is marked as one. */
export function fetchForPage(params: Parameters<typeof fetchOnce>[0]): Promise<HopResponse> {
  return fetchOnce(params).catch((caughtError: unknown) => {
    throw asRequestFailure(caughtError);
  });
}

/**
 * One request on the network, with no redirect followed: the answer as it is, for the caller to
 * judge. The body is read up to `maxBytes` (a larger one, declared or not, ends the request),
 * and the whole call, the connection and the body included, ends after `timeoutMs` or when
 * `signal` aborts. Throws when the host has no address that may be reached from where the request
 * comes (see `NetworkAccess`).
 */
export async function fetchOnce(params: {
  request: HopSend;
  network: NetworkAccess;
  maxBytes: number;
  timeoutMs: number;
  signal: AbortSignal;
}): Promise<HopResponse> {
  const { request, network, maxBytes, timeoutMs } = params;
  const signal = AbortSignal.any([params.signal, AbortSignal.timeout(timeoutMs)]);
  const url = new URL(request.url);
  const dispatcher = await network.dispatcherFor({ url, signal, reach: request.reach });
  const hasBody = request.body !== null && !['GET', 'HEAD'].includes(request.method);

  try {
    const response = await withAbort({
      signal,
      operation: fetch(url.href, {
        signal,
        dispatcher,
        method: request.method,
        redirect: 'manual',
        headers: forwardedHeaders(request.headers),
        ...(hasBody && { body: request.body }),
      }),
    });

    if (Number(response.headers.get('content-length')) > maxBytes) {
      await response.body?.cancel();

      throw new ResponseLimitError();
    }

    const body = await readCapped({ response, maxBytes, signal });
    const headers = Object.fromEntries(
      [...response.headers.entries()].filter(
        ([name]) => !DROPPED_RESPONSE_HEADERS.includes(name.toLowerCase()),
      ),
    );

    return {
      status: response.status,
      headers,
      setCookies: response.headers.getSetCookie(),
      location: response.headers.get('location'),
      body,
    };
  } finally {
    // Destroy rather than close: a cut-off or failed response must not keep its socket.
    await dispatcher.destroy();
  }
}
