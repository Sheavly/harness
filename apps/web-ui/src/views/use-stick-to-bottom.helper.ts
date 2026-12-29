import { useCallback, useEffect, useRef, useState, type UIEvent } from 'react';
import { FOLLOW_SLACK_PIXELS } from '../catalogue/catalogue.constants.js';
import type { StickToBottom } from './views.types.js';

/**
 * Keeps the end of a scrolling region in view while the reader is at the end, as a chat is read,
 * and leaves a reader who scrolled up where they are. The region and its content are observed, so
 * a reply growing, a view arriving and the region itself changing size (an approval that docks
 * above the prompt box) all follow without a render asking for it. It moves the scroll position
 * and nothing else: never the focus.
 */
export function useStickToBottom(): StickToBottom {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  const [atEnd, setAtEnd] = useState(true);
  const scrollToEnd = useCallback(() => {
    const region = scroller.current;

    if (region !== null) region.scrollTop = region.scrollHeight;
  }, []);
  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const region = event.currentTarget;
    const near =
      region.scrollHeight - region.scrollTop - region.clientHeight <= FOLLOW_SLACK_PIXELS;

    pinned.current = near;
    setAtEnd(near);
  }, []);

  useEffect(() => {
    const region = scroller.current;
    const inner = content.current;

    if (region === null || inner === null) return undefined;

    const observer = new ResizeObserver(() => {
      if (pinned.current) scrollToEnd();
    });

    observer.observe(region);
    observer.observe(inner);
    scrollToEnd();

    return () => {
      observer.disconnect();
    };
  }, [scrollToEnd]);

  const jumpToEnd = useCallback(() => {
    pinned.current = true;
    setAtEnd(true);
    scrollToEnd();
  }, [scrollToEnd]);

  return { scroller, content, onScroll, atEnd, jumpToEnd };
}
