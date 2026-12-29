import { createContext, useContext, useEffect } from 'react';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { MediaFrame } from '@sheavly/ui-runtime/frames/frames.types';
import { MAX_KEPT_FRAMES } from './catalogue.constants.js';
import type { KeptFrames } from './catalogue.types.js';

/**
 * Where a conversation's page keeps the newest frame of each live stream, which it sets and a
 * live view reads. Nothing is kept where nothing sets it. The page keeps it for one conversation
 * (it is made again for another), so a frame never reaches a view of another conversation.
 */
export const KeptFramesContext = createContext<KeptFrames | undefined>(undefined);

/** The key of a stream: the extension the host stamped on the view, never a string of the view, and the stream's name. */
function keyOf(params: { owner: ViewOwner; stream: string }): string | undefined {
  const { owner, stream } = params;

  return owner.by === 'extension' ? `${owner.extension}:${stream}` : undefined;
}

/** Keeps `frame` as the newest of its stream, and no more than `MAX_KEPT_FRAMES` streams: the oldest goes. */
function keepFrame(params: { kept: KeptFrames; key: string; frame: MediaFrame }): void {
  const { kept, key, frame } = params;

  kept.delete(key);
  kept.set(key, frame);

  const oldest = kept.keys().next();

  if (kept.size > MAX_KEPT_FRAMES && !oldest.done) kept.delete(oldest.value);
}

/**
 * The frame to draw: the runtime's newest, and until it has heard one the last that this page
 * kept for the stream, which is what keeps a picture on screen while a new layout's runtime
 * starts following it. Each frame the runtime gives is kept for the next change.
 */
export function useKeptFrame(params: {
  owner: ViewOwner;
  stream: string;
  frame: MediaFrame | undefined;
}): MediaFrame | undefined {
  const { frame } = params;
  const kept = useContext(KeptFramesContext);
  const key = keyOf(params);

  useEffect(() => {
    if (kept !== undefined && key !== undefined && frame !== undefined) {
      keepFrame({ kept, key, frame });
    }
  }, [kept, key, frame]);

  if (frame !== undefined || kept === undefined || key === undefined) return frame;

  return kept.get(key);
}
