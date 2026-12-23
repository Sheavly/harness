import { LIVE_CONTENT_TYPE } from '@sheavly/protocol/live/live.constants';
import { encodeLiveFrame } from '@sheavly/protocol/live/live-frame.utils';
import type { startRecordingBackend } from './recording-backend.fake.js';

type RecordingBackend = Awaited<ReturnType<typeof startRecordingBackend>>;

/** Test-only: the bytes of one live frame of `stream`, numbered `seq`, a PNG head and `size` bytes in all. */
export function liveFrameBytes(params: {
  stream?: string;
  seq: number;
  size?: number;
  payload?: Uint8Array;
}): Uint8Array {
  const bytes = params.payload ?? new Uint8Array(params.size ?? 16);

  if (params.payload === undefined) bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

  return encodeLiveFrame({
    header: {
      stream: params.stream ?? 'cam.view',
      seq: params.seq,
      mediaType: 'image/png',
      width: 2,
      height: 2,
      at: 1,
    },
    bytes,
  });
}

/**
 * Test-only: makes the backend answer as the live route does: `200 application/octet-stream` at
 * once, then each of `chunks` as one write, and then it holds the stream open until the page leaves.
 */
export function serveLiveChunks(params: {
  backend: RecordingBackend;
  chunks: readonly Uint8Array[];
}): void {
  params.backend.handle(({ response }) => {
    response.writeHead(200, { 'content-type': LIVE_CONTENT_TYPE });

    for (const chunk of params.chunks) response.write(chunk);
  });
}

/**
 * Test-only: makes the backend write `chunkBytes` at a time for as long as it is let (`total` bytes
 * at most), and wait for the socket to drain whenever a write says it cannot take more. `state`
 * says how many bytes it had written when it first had to wait, and how many in all.
 */
export function pumpWhileDraining(params: {
  backend: RecordingBackend;
  chunkBytes: number;
  total: number;
}): { stalledAt: () => number | undefined; written: () => number } {
  const state = { stalledAt: undefined as number | undefined, written: 0 };

  params.backend.handle(({ response }) => {
    response.writeHead(200, { 'content-type': LIVE_CONTENT_TYPE });

    void (async () => {
      const chunk = new Uint8Array(params.chunkBytes);
      // A page that left ends the wait too: nothing will drain a closed response.
      const left = new Promise<void>((resolve) => response.once('close', () => resolve()));

      while (state.written < params.total && !response.destroyed) {
        state.written += chunk.byteLength;

        if (!response.write(chunk)) {
          state.stalledAt ??= state.written;
          await Promise.race([
            new Promise<void>((resolve) => response.once('drain', resolve)),
            left,
          ]);
        }
      }
    })();
  });

  return { stalledAt: () => state.stalledAt, written: () => state.written };
}
