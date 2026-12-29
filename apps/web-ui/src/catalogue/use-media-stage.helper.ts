import { useEffect, useRef, type PointerEvent } from 'react';
import { MAX_MEDIA_TEXT_CHARS } from '@sheavly/protocol/view/media.constants';
import type { MediaHandle } from '@sheavly/ui-react/media/media.types';
import type { MediaStageInput } from './catalogue.types.js';
import { pointerInputOf, wheelInputOf } from './media-input.utils.js';

/** A paste as the wire's text: line ends as line feeds (a carriage return is a control character), and not too long. */
const pastedTextOf = (text: string): string =>
  text.replaceAll(/\r\n?/gu, '\n').slice(0, MAX_MEDIA_TEXT_CHARS);

/**
 * What the user does over a live picture, as the events the runtime takes: pointer down, up and
 * move, the wheel and a paste, each placed as a fraction of the picture. The runtime decides what
 * goes (a kind the view did not offer is refused there, and a paste only while captured); this
 * only turns the browser's events into the wire's. The wheel is a native listener on the element,
 * since React's is passive and could not keep the page from scrolling under a view that took the
 * turn. A button held when the pointer leaves is let go at the edge, so the view never sees one
 * stuck down.
 */
export function useMediaStage(params: { send: MediaHandle['send'] }): MediaStageInput {
  const { send } = params;
  const ref = useRef<HTMLButtonElement>(null);
  const held = useRef<number | undefined>(undefined);

  useEffect(() => {
    const stage = ref.current;

    if (stage === null) return undefined;

    const onWheel = (event: WheelEvent) => {
      const input = wheelInputOf({ event, rect: stage.getBoundingClientRect() });

      if (input !== undefined && send({ input }).ok) event.preventDefault();
    };

    stage.addEventListener('wheel', onWheel, { passive: false });

    return () => {
      stage.removeEventListener('wheel', onWheel);
    };
  }, [send]);

  const point = (params: {
    phase: 'down' | 'up' | 'move';
    event: PointerEvent<HTMLElement>;
    button?: number;
  }) => {
    const { phase, event, button } = params;
    const rect = event.currentTarget.getBoundingClientRect();
    const input = pointerInputOf({ phase, event, rect, ...(button !== undefined && { button }) });

    if (input === undefined) return;

    if (phase === 'down') held.current = event.button;

    if (phase === 'up') held.current = undefined;

    send({ input });
  };
  const letGo = (event: PointerEvent<HTMLElement>) => {
    if (held.current !== undefined) point({ phase: 'up', event, button: held.current });
  };

  return {
    ref,
    props: {
      onPointerDown: (event) => {
        point({ phase: 'down', event });
      },
      onPointerUp: (event) => {
        point({ phase: 'up', event });
      },
      onPointerMove: (event) => {
        point({ phase: 'move', event });
      },
      onPointerLeave: letGo,
      onPointerCancel: letGo,
      onContextMenu: (event) => {
        event.preventDefault();
      },
      onPaste: (event) => {
        const text = pastedTextOf(event.clipboardData.getData('text/plain'));

        event.preventDefault();

        if (text !== '') send({ input: { t: 'text', text } });
      },
    },
  };
}
