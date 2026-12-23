import { describe, expect, it } from 'vitest';
import { mediaInputBatchSchema, mediaInputSchema } from '../media-input.validator.js';

const mods = { shift: false, ctrl: false, alt: false, meta: false };
const pointer = { t: 'pointer', phase: 'down', x: 0.5, y: 0.25, button: 0, mods };
const wheel = { t: 'wheel', x: 0.1, y: 0.9, dx: 0, dy: 120, mods };
const key = { t: 'key', phase: 'down', key: 'a', code: 'KeyA', mods };
const text = { t: 'text', text: 'héllo' };

const accepts = (value: unknown) => mediaInputSchema.safeParse(value).success;

describe('a media input', () => {
  it('is a pointer, a wheel, a key or a text event', () => {
    for (const input of [pointer, wheel, key, text]) expect(accepts(input)).toBe(true);
  });

  it('is strict: a field of its own is refused', () => {
    for (const input of [pointer, wheel, key, text]) {
      expect(accepts({ ...input, extra: 1 })).toBe(false);
    }

    expect(accepts({ ...pointer, mods: { ...mods, hyper: true } })).toBe(false);
  });

  it('refuses a kind it does not know', () => {
    expect(accepts({ t: 'touch', x: 0, y: 0 })).toBe(false);
    expect(accepts({ t: '__proto__' })).toBe(false);
    expect(accepts(null)).toBe(false);
  });

  it('takes the button and the phases it lists and no others', () => {
    expect(accepts({ ...pointer, button: 3 })).toBe(false);
    expect(accepts({ ...pointer, button: '0' })).toBe(false);
    expect(accepts({ ...pointer, phase: 'cancel' })).toBe(false);
    expect(accepts({ ...key, phase: 'press' })).toBe(false);
  });

  it('needs every modifier, as a boolean', () => {
    const { shift: _shift, ...partial } = mods;

    expect(accepts({ ...pointer, mods: partial })).toBe(false);
    expect(accepts({ ...pointer, mods: { ...mods, shift: 1 } })).toBe(false);
  });
});

describe('a position', () => {
  it.each(['x', 'y'])('keeps %s inside the frame: 0 to 1, both ends included', (axis) => {
    expect(accepts({ ...pointer, [axis]: 0 })).toBe(true);
    expect(accepts({ ...pointer, [axis]: 1 })).toBe(true);
    expect(accepts({ ...wheel, [axis]: 0 })).toBe(true);
    expect(accepts({ ...wheel, [axis]: 1 })).toBe(true);
  });

  it.each([
    ['below 0', -0.0001],
    ['above 1', 1.0001],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
    ['a pixel position', 640],
    ['a string', '0.5'],
    ['null', null],
  ])('refuses a coordinate that is %s', (_name, value) => {
    for (const axis of ['x', 'y']) {
      expect(accepts({ ...pointer, [axis]: value })).toBe(false);
      expect(accepts({ ...wheel, [axis]: value })).toBe(false);
    }
  });

  it('refuses a wheel distance that is not finite or is beyond 10,000 either way', () => {
    expect(accepts({ ...wheel, dx: 10_000, dy: -10_000 })).toBe(true);
    expect(accepts({ ...wheel, dx: 10_001 })).toBe(false);
    expect(accepts({ ...wheel, dy: -10_001 })).toBe(false);
    expect(accepts({ ...wheel, dx: Number.NaN })).toBe(false);
    expect(accepts({ ...wheel, dy: Number.POSITIVE_INFINITY })).toBe(false);
  });
});

describe('a key and a text event', () => {
  it('bound the key, the code and the text', () => {
    expect(accepts({ ...key, key: 'k'.repeat(32) })).toBe(true);
    expect(accepts({ ...key, key: 'k'.repeat(33) })).toBe(false);
    expect(accepts({ ...key, key: '' })).toBe(false);
    expect(accepts({ ...key, code: 'c'.repeat(33) })).toBe(false);
    expect(accepts({ t: 'text', text: 'a'.repeat(1000) })).toBe(true);
    expect(accepts({ t: 'text', text: 'a'.repeat(1001) })).toBe(false);
    expect(accepts({ t: 'text', text: '' })).toBe(false);
  });

  it('never carry Escape: a key event that spells it is not valid, and the text may not hold the character', () => {
    for (const spelled of ['Escape', 'Esc', 'ESCAPE', ' escape\t', '\u001b']) {
      expect(accepts({ ...key, key: spelled })).toBe(false);
      expect(accepts({ ...key, phase: 'up', key: spelled })).toBe(false);
    }

    expect(accepts({ ...key, key: 'Unidentified', code: 'Escape' })).toBe(false);
    expect(accepts({ ...key, key: '[', mods: { ...mods, ctrl: true } })).toBe(false);
    expect(accepts({ ...key, key: 'Escape', mods: { ...mods, shift: true } })).toBe(false);
    expect(accepts({ t: 'text', text: 'a\u001bb' })).toBe(false);
    expect(accepts({ t: 'text', text: 'Escape' })).toBe(true);
  });

  it('never carry Control and 3, which a terminal reads as Escape', () => {
    expect(accepts({ ...key, key: '3', code: 'Digit3', mods: { ...mods, ctrl: true } })).toBe(
      false,
    );
    expect(accepts({ ...key, key: '3', code: 'Digit3' })).toBe(true);
  });

  it('refuse text with a control character but a tab and a line feed, the C1 controls included', () => {
    for (const control of ['\u0007', '\u007f', '\u0080', '\u009b', '\u009d', '\u009f', '\r']) {
      expect(accepts({ t: 'text', text: `a${control}b` })).toBe(false);
    }

    expect(accepts({ t: 'text', text: 'a\tb\nc' })).toBe(true);
    expect(accepts({ t: 'text', text: 'a\u00a0b' })).toBe(true);
  });
});

describe('a batch', () => {
  const many = (count: number) => Array.from({ length: count }, () => pointer);
  const parses = (value: unknown) => mediaInputBatchSchema.safeParse(value).success;

  it('holds at most 64 events', () => {
    expect(parses(many(64))).toBe(true);
    expect(parses(many(65))).toBe(false);
    expect(parses([])).toBe(true);
  });

  it('is refused whole when one event is not valid or is Escape', () => {
    expect(parses([pointer, { ...pointer, x: 2 }])).toBe(false);
    expect(parses([pointer, { ...key, key: 'Escape' }, text])).toBe(false);
  });

  it('is an array: nothing else is a batch', () => {
    expect(parses(pointer)).toBe(false);
    expect(parses('x')).toBe(false);
    expect(parses(undefined)).toBe(false);
  });
});
