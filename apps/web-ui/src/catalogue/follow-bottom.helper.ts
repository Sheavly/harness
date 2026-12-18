import { useCallback, useLayoutEffect, useRef, type RefObject, type UIEvent } from 'react';
import { FOLLOW_SLACK_PIXELS } from './catalogue.constants.js';

/**
 * What lets a log keep its end in view as lines arrive, as a reader of a terminal expects, and
 * never against them: it scrolls to the end after an update only when the reader had it at the end
 * before, so a reader who scrolled up to read is left where they are. It moves the scroll position
 * and nothing else: it never moves the focus, since a view that took the focus from what the
 * user is doing would be a trap (spec §7.6). `changed` is whatever changes when lines arrive.
 */
export function useFollowBottom(params: { enabled: boolean; changed: number }): {
  ref: RefObject<HTMLPreElement | null>;
  onScroll: (event: UIEvent<HTMLPreElement>) => void;
} {
  const { enabled, changed } = params;
  const ref = useRef<HTMLPreElement>(null);
  const atEnd = useRef(true);
  const onScroll = useCallback((event: UIEvent<HTMLPreElement>) => {
    const block = event.currentTarget;

    atEnd.current =
      block.scrollHeight - block.scrollTop - block.clientHeight <= FOLLOW_SLACK_PIXELS;
  }, []);

  useLayoutEffect(() => {
    const block = ref.current;

    if (enabled && block !== null && atEnd.current) {
      block.scrollTop = block.scrollHeight;
    }
  }, [enabled, changed]);

  return { ref, onScroll };
}
