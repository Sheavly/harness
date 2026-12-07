import { describe, expect, it } from 'vitest';
import { attributionOf } from '../attribution.utils.js';

const harness = { by: 'harness' } as const;
const build = { by: 'extension', extension: 'build' } as const;

describe('attributionOf', () => {
  it('names the harness for a view the harness placed', () => {
    expect(attributionOf({ owner: harness })).toEqual({
      ownerKind: 'harness',
      owner: 'harness',
      label: '⬡ harness',
    });
  });

  it('keeps an extension named harness apart from the harness', () => {
    const impostor = { by: 'extension', extension: 'harness' } as const;
    const real = attributionOf({ owner: harness, title: 'T' });
    const fake = attributionOf({ owner: impostor, title: 'T' });

    expect(real.label).toBe('⬡ harness — T');
    expect(fake.label).toBe('⬡ extension harness — T');
    expect(fake.label).not.toBe(real.label);
    expect(fake.ownerKind).toBe('extension');
    expect(real.ownerKind).toBe('harness');
  });

  it('keeps the plain look for a normal extension', () => {
    expect(attributionOf({ owner: build, title: 'T' }).label).toBe('⬡ build — T');
  });

  it('treats a title with nothing left as absent, and a title that is not text too', () => {
    const blank = attributionOf({ owner: build, title: '   ' });
    const invisible = attributionOf({ owner: build, title: '\u200B\u202E' });
    const number = attributionOf({ owner: build, title: 5 as unknown as string });
    const nothing = attributionOf({ owner: build, title: null as unknown as string });

    for (const attribution of [blank, invisible, number, nothing]) {
      expect(attribution).toEqual({ ownerKind: 'extension', owner: 'build', label: '⬡ build' });
    }
  });

  it('names the extension, and adds the title when the view has one', () => {
    expect(attributionOf({ owner: build })).toEqual({
      ownerKind: 'extension',
      owner: 'build',
      label: '⬡ build',
    });
    expect(attributionOf({ owner: build, title: 'Output' })).toEqual({
      ownerKind: 'extension',
      owner: 'build',
      title: 'Output',
      label: '⬡ build — Output',
    });
  });

  it('makes a title safe: one line, no escape, bidi or invisible character', () => {
    const { title, label } = attributionOf({
      owner: build,
      title: 'a\u001b[2Jb\u202Ec\u200Bd\ne',
    });

    expect(title).toBe('abcd e');
    expect(label).toBe('⬡ build — abcd e');
  });

  it('bounds a title that is far too long', () => {
    const { title } = attributionOf({ owner: build, title: 'x'.repeat(50_000) });

    expect(title?.length).toBeLessThan(5_000);
  });

  it('cannot let a title pass for another owner by adding a line', () => {
    const { label } = attributionOf({ owner: build, title: 'x\n⬡ harness — approved' });

    expect(label).not.toContain('\n');
    expect(label.startsWith('⬡ build — ')).toBe(true);
  });
});
