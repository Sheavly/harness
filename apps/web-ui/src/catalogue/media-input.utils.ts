import { MAX_MEDIA_WHEEL_DELTA } from '@sheavly/protocol/view/media.constants';
import type { MediaInput } from '@sheavly/protocol/view/media.types';
import { PIXELS_PER_LINE, PIXELS_PER_PAGE } from './catalogue.constants.js';
import type { KeyGesture, PointerGesture, WheelGesture } from './catalogue.types.js';

type Mods = { shift: boolean; ctrl: boolean; alt: boolean; meta: boolean };

const modsOf = (event: {
  shiftKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  metaKey: boolean;
}): Mods => ({
  shift: event.shiftKey,
  ctrl: event.ctrlKey,
  alt: event.altKey,
  meta: event.metaKey,
});

/** A position in the picture as a fraction from 0 to 1, held to the picture's edge: a drag may end outside it. */
function fractionOf(params: { at: number; from: number; size: number }): number {
  const { at, from, size } = params;

  return Math.min(1, Math.max(0, (at - from) / size));
}

/**
 * Where in the picture a pointer or a wheel is, as fractions of its width and height, or nothing
 * when the picture has no size to measure against (it is not drawn yet).
 */
function placeOf(params: {
  event: { clientX: number; clientY: number };
  rect: { left: number; top: number; width: number; height: number };
}): { x: number; y: number } | undefined {
  const { event, rect } = params;

  if (!(rect.width > 0) || !(rect.height > 0)) return undefined;

  return {
    x: fractionOf({ at: event.clientX, from: rect.left, size: rect.width }),
    y: fractionOf({ at: event.clientY, from: rect.top, size: rect.height }),
  };
}

/** The button a pointer event is about: the one that changed for down and up, the lowest held for a move. */
function buttonOf(gesture: PointerGesture): 0 | 1 | 2 | undefined {
  const { event, phase } = gesture;
  const button = gesture.button ?? event.button;

  if (phase !== 'move') return button === 0 || button === 1 || button === 2 ? button : undefined;

  // `buttons` is a mask: 1 the primary, 2 the secondary, 4 the middle; a move with none held is 0.
  if (event.buttons & 4) return 1;

  return event.buttons & 2 ? 2 : 0;
}

/** The pointer event as the wire has it, or nothing for a button the wire has no word for or a picture not yet drawn. */
export function pointerInputOf(gesture: PointerGesture): MediaInput | undefined {
  const { event, rect, phase } = gesture;
  const place = placeOf({ event, rect });
  const button = buttonOf(gesture);

  if (place === undefined || button === undefined) return undefined;

  return { t: 'pointer', phase, ...place, button, mods: modsOf(event) };
}

const pixelsOf = (params: { delta: number; mode: number }): number => {
  const scale = [1, PIXELS_PER_LINE, PIXELS_PER_PAGE][params.mode] ?? 1;

  return Math.min(MAX_MEDIA_WHEEL_DELTA, Math.max(-MAX_MEDIA_WHEEL_DELTA, params.delta * scale));
};

/** The wheel event as the wire has it, in pixels whatever unit the browser used, or nothing before the picture is drawn. */
export function wheelInputOf(gesture: WheelGesture): MediaInput | undefined {
  const { event, rect } = gesture;
  const place = placeOf({ event, rect });

  if (place === undefined) return undefined;

  return {
    t: 'wheel',
    ...place,
    dx: pixelsOf({ delta: event.deltaX, mode: event.deltaMode }),
    dy: pixelsOf({ delta: event.deltaY, mode: event.deltaMode }),
    mods: modsOf(event),
  };
}

/** The key event as the wire has it: the browser's own `key` and `code`, which the runtime checks. */
export function keyInputOf(gesture: KeyGesture): MediaInput {
  const { event, phase } = gesture;

  return {
    t: 'key',
    phase,
    key: event.key,
    ...(event.code !== '' && { code: event.code }),
    mods: modsOf(event),
  };
}
