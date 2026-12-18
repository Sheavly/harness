import { useEffect, useRef, useState } from 'react';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { UiRuntime, ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { WebClient } from '../ports/ports.types.js';
import { createWebRuntime } from './create-web-runtime.helper.js';

/**
 * The runtime the page draws, made for the container's width class. A runtime has one width class
 * for life, so a new class makes a new runtime: it is filled from the feed apart, and replaces the
 * one in use only once it holds views, so the page never goes blank at a boundary. The old one is
 * closed after the page has drawn the new one. What the old one kept locally (typed form values,
 * which sections are open) is lost at that point. Nothing is made while `widthClass` is unknown,
 * and the runtime in use is closed when the page goes away.
 */
export function useFittedRuntime(params: {
  client: WebClient;
  id: ConversationId;
  feed: ViewFeed;
  widthClass: WidthClass | undefined;
}): UiRuntime | undefined {
  const { client, id, feed, widthClass } = params;
  const [drawn, setDrawn] = useState<UiRuntime | undefined>(undefined);
  // The runtime in use, and the ones replaced that the next commit closes.
  const inUse = useRef<UiRuntime | undefined>(undefined);
  const retired = useRef<UiRuntime[]>([]);

  useEffect(() => {
    if (widthClass === undefined) return undefined;

    const made = createWebRuntime({ client, id, feed, widthClass });
    let adopted = false;
    const adoptWhenFilled = () => {
      if (adopted || (inUse.current && made.views('transcript').length === 0)) return;

      adopted = true;

      if (inUse.current) retired.current.push(inUse.current);

      inUse.current = made;
      setDrawn(made);
    };
    const leave = made.subscribeSurface({ surface: 'transcript', listener: adoptWhenFilled });

    adoptWhenFilled();

    return () => {
      leave();

      if (!adopted) made.close();
    };
  }, [client, id, feed, widthClass]);

  useEffect(() => {
    for (const old of retired.current.splice(0)) old.close();
  });

  useEffect(
    () => () => {
      inUse.current?.close();
      inUse.current = undefined;
    },
    [],
  );

  return drawn;
}
