import { useEffect, useRef, useState } from 'react';
import type { MediaFrame } from '@sheavly/ui-runtime/frames/frames.types';
import { checkFrame } from './frame-check.utils.js';
import { FRAME_DRAW_INTERVAL_MS } from './images.constants.js';
import type { FrameState } from './images.types.js';

/**
 * The newest `frame` that is at least `FRAME_DRAW_INTERVAL_MS` after the last one let through: one
 * that comes sooner waits for its turn, and a newer one replaces it, so what is dropped is dropped
 * and nothing queues. No frame (the stream went) is let through at once.
 */
function useAtMostEvery(frame: MediaFrame | undefined): MediaFrame | undefined {
  const [due, setDue] = useState(frame);
  const last = useRef(Number.NEGATIVE_INFINITY);

  useEffect(() => {
    if (frame === undefined) {
      setDue(undefined);

      return undefined;
    }

    const show = () => {
      last.current = performance.now();
      setDue(frame);
    };
    const wait = last.current + FRAME_DRAW_INTERVAL_MS - performance.now();

    if (wait <= 0) {
      show();

      return undefined;
    }

    const timer = setTimeout(show, wait);

    return () => {
      clearTimeout(timer);
    };
  }, [frame]);

  return due;
}

/**
 * The state of the live picture a stream's newest frame is, for the page: it checks the frame
 * (`checkFrame`) and, only for one that passes, makes a `blob:` address for it, at most about 30 a
 * second however fast frames come. Like `useCheckedImage`, the one place that makes such an address
 * for a frame, so the one place that revokes it: when the next frame replaces it, when the stream
 * goes and when the component does. A picture already on screen stays drawn after its address is
 * revoked, so a replacement shows no gap.
 */
export function useCheckedFrame(frame: MediaFrame | undefined): FrameState {
  const due = useAtMostEvery(frame);
  const [shown, setShown] = useState<FrameState>({ status: 'none' });

  useEffect(() => {
    if (due === undefined) {
      setShown({ status: 'none' });

      return undefined;
    }

    const checked = checkFrame(due);

    if (checked.kind === 'refused') {
      setShown({ status: 'refused', reason: checked.reason });

      return undefined;
    }

    const url = URL.createObjectURL(checked.blob);

    setShown({ status: 'ready', url });

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [due]);

  return due === undefined ? { status: 'none' } : shown;
}
