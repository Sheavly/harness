import type { PortFrame } from '../live/live.types.js';
import { yieldTurn } from '../live/yield-turn.helper.js';

/** A frame as the client delivers it: the header the contract says and a PNG start for bytes. */
export function portFrame(params: { seq: number; stream?: string; size?: number }): PortFrame {
  const { seq, stream = 'browser.page', size = 8 } = params;
  const bytes = new Uint8Array(size);

  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].slice(0, size));

  return {
    header: { stream, seq, mediaType: 'image/png', width: 2, height: 2, at: 1_700_000_000_000 },
    bytes,
  };
}

/** Lets what a test pushed be read and told: a few turns of the event loop. */
export async function settleFrames(): Promise<void> {
  for (let turn = 0; turn < 4; turn += 1) await yieldTurn();
}
