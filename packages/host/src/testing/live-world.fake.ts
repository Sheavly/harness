import type { ExtensionLiveFrame } from '@sheavly/extension/live/live.types';
import type { LiveFrames } from '../live/live.types.js';
import { LiveFramesHub } from '../live/live-frames-hub.service.js';

/** Test-only: a frame of `stream`, numbered `seq`, of `size` bytes whose first byte is `seq` modulo 256. */
export function frameOf(params: {
  stream: string;
  seq: number;
  size?: number;
}): ExtensionLiveFrame {
  const bytes = new Uint8Array(params.size ?? 8);

  bytes.fill(params.seq % 256);

  return {
    stream: params.stream,
    seq: params.seq,
    mediaType: 'image/png',
    width: 2,
    height: 2,
    at: 1,
    bytes,
  };
}

/** Test-only: a hub with the streams `streams` open, as an extension's host tells it. */
export function openHub(streams: readonly string[]): LiveFramesHub {
  const hub = new LiveFramesHub();

  for (const stream of streams) hub.sink.open(stream);

  return hub;
}

/**
 * Test-only: the next value of `reader`, or `'waiting'` when it has nothing and would wait for a
 * frame. A read that waited stays pending, so use it last, and leave the reader afterwards.
 */
export async function nextOrWaiting(
  reader: LiveFrames,
): Promise<ExtensionLiveFrame | 'ended' | 'waiting'> {
  const waiting = new Promise<'waiting'>((resolve) => setTimeout(() => resolve('waiting'), 20));
  const next = reader.next().then((step) => (step.done ? ('ended' as const) : step.value));

  return Promise.race([next, waiting]);
}

/** Test-only: the sequence numbers of the next `count` frames `reader` gives, waiting for each. */
export async function taken(params: { reader: LiveFrames; count: number }): Promise<number[]> {
  const seqs: number[] = [];

  for (let read = 0; read < params.count; read += 1) {
    const step = await params.reader.next();

    if (step.done) return seqs;

    seqs.push(step.value.seq);
  }

  return seqs;
}
