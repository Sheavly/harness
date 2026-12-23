const MODS = { shift: false, ctrl: false, alt: false, meta: false };

/** A pointer event at a position of the frame, `move` unless said. */
export function pointer(params: { x?: number; y?: number; phase?: 'down' | 'up' | 'move' } = {}) {
  const { x = 0.5, y = 0.5, phase = 'move' } = params;

  return { t: 'pointer', phase, x, y, button: 0, mods: MODS } as const;
}

/** A wheel turn. */
export function wheel(dy = 120) {
  return { t: 'wheel', x: 0.5, y: 0.5, dx: 0, dy, mods: MODS } as const;
}

/** A key event as a browser spells it: `key`, and `code` when given, with modifiers on request. */
export function key(params: { key: string; code?: string; phase?: 'down' | 'up'; ctrl?: boolean }) {
  const { key: name, code, phase = 'down', ctrl = false } = params;

  return {
    t: 'key',
    phase,
    key: name,
    ...(code !== undefined && { code }),
    mods: { ...MODS, ctrl },
  } as const;
}

/**
 * A key event whose `key` reads `first` the first time and `later` every time after: what a
 * hostile caller hands over to make a check see one thing and the use another.
 */
export function shiftingKey(params: { first: string; later: string }) {
  let reads = 0;

  return {
    t: 'key',
    phase: 'down',
    get key() {
      reads += 1;

      return reads === 1 ? params.first : params.later;
    },
    mods: MODS,
  };
}

/** Typed or pasted text. */
export function text(value: string) {
  return { t: 'text', text: value } as const;
}
