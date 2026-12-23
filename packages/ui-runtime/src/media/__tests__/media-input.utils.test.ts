import { describe, expect, it } from 'vitest';
import { key, pointer, text } from '../../testing/media-events.fake.js';
import { readInput } from '../media-input.utils.js';

describe('readInput', () => {
  it('gives back a parse of the event, never the caller’s object', () => {
    const event = pointer({ x: 0.25 });
    const read = readInput({ input: event });

    expect(read).toEqual({ ok: true, input: event });
    expect(read.ok && read.input).not.toBe(event);
  });

  it('refuses what is not an event of the wire as invalid', () => {
    for (const bad of [
      pointer({ x: 2 }),
      pointer({ y: Number.NaN }),
      { t: 'key', phase: 'down', key: 'a' },
      { ...key({ key: 'a' }), extra: 1 },
      text(''),
      undefined,
    ]) {
      expect(readInput({ input: bad })).toEqual({ ok: false, reason: 'invalid' });
    }
  });

  it.each([
    ['Escape', key({ key: 'Escape', code: 'Escape' })],
    ['Esc', key({ key: 'Esc' })],
    ['in capitals', key({ key: 'ESCAPE' })],
    ['with a space', key({ key: ' Escape ' })],
    ['as its code alone', key({ key: 'Unidentified', code: 'Escape' })],
    ['with Control and an opening bracket', key({ key: '[', ctrl: true })],
    ['as the character', key({ key: '\u001b' })],
    ['released', key({ key: 'Escape', phase: 'up' })],
    ['in pasted text', text('before\u001bafter')],
  ])('is escape: %s', (_name, input) => {
    expect(readInput({ input })).toEqual({ ok: false, reason: 'escape' });
  });

  it('is escape for a key whose legacy code is 27, however it is named', () => {
    expect(readInput({ input: key({ key: 'Unidentified' }), legacyCode: 27 })).toEqual({
      ok: false,
      reason: 'escape',
    });
    expect(readInput({ input: key({ key: 'a' }), legacyCode: '27' })).toEqual({
      ok: false,
      reason: 'escape',
    });
    expect(readInput({ input: key({ key: 'a' }), legacyCode: 65 }).ok).toBe(true);
  });

  it('does not take the word for the key, and a legacy code is read for keys only', () => {
    expect(readInput({ input: text('Escape') }).ok).toBe(true);
    expect(readInput({ input: pointer(), legacyCode: 27 }).ok).toBe(true);
  });

  it('uses what it checked: a getter that says Escape only the second time gives the first', () => {
    let reads = 0;
    const event = {
      t: 'key',
      phase: 'down',
      get key() {
        reads += 1;

        return reads === 1 ? 'a' : 'Escape';
      },
      mods: { shift: false, ctrl: false, alt: false, meta: false },
    };
    const read = readInput({ input: event });

    expect(read.ok && read.input.t === 'key' && read.input.key).toBe('a');
  });
});
