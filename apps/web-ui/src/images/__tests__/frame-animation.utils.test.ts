// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import {
  frameOf,
  pngOfSize,
  pngWithChunks,
  webpOfSize,
  webpWithChunks,
} from '../../testing/frame-bytes.fake.js';
import { frameIsAnimated } from '../frame-animation.utils.js';
import { checkFrame } from '../frame-check.utils.js';

const SIZE = { width: 64, height: 48 };
const png = (names: string[]) => frameOf({ bytes: pngWithChunks({ ...SIZE, names }) });
const webp = (params: { flags: number; names: string[] }) =>
  frameOf({ bytes: webpWithChunks({ ...SIZE, ...params }), mediaType: 'image/webp' });
const reason = (frame: ReturnType<typeof frameOf>) => {
  const checked = checkFrame(frame);

  return checked.kind === 'refused' ? checked.reason : checked.kind;
};

describe('an animated PNG is not a live frame', () => {
  it.each([
    ['its control chunk', ['acTL']],
    ['a frame’s control chunk', ['fcTL']],
    ['a frame’s data chunk', ['fdAT']],
    ['the three of a real one', ['acTL', 'fcTL', 'fdAT']],
    ['one after other chunks the picture may have', ['gAMA', 'pHYs', 'tEXt', 'acTL']],
  ])('is refused for %s', (_name, names) => {
    expect(frameIsAnimated(png(names))).toBe(true);
    expect(reason(png(names))).toBe('animated');
  });

  it('is accepted as a still picture without them, with the other chunks a PNG has', () => {
    for (const names of [[], ['gAMA'], ['gAMA', 'pHYs', 'tEXt', 'iCCP']]) {
      expect(frameIsAnimated(png(names))).toBe(false);
      expect(reason(png(names))).toBe('ready');
    }
  });
});

describe('an animated WebP is not a live frame', () => {
  it('is refused when its extended header says it is an animation, whatever else it holds', () => {
    expect(reason(webp({ flags: 0x02, names: [] }))).toBe('animated');
    expect(reason(webp({ flags: 0x12, names: [] }))).toBe('animated');
    expect(reason(webp({ flags: 0xff, names: ['ICCP'] }))).toBe('animated');
  });

  it.each([['ANIM'], ['ANMF'], ['ICCP', 'ANIM', 'ANMF']])(
    'is refused for the chunks %s even when the header does not say so',
    (...names) => {
      expect(reason(webp({ flags: 0, names }))).toBe('animated');
    },
  );

  it('is accepted as a still picture: no animation bit, and the other flags a still has', () => {
    for (const flags of [0, 0x10, 0x20, 0x04, 0x08, 0x3c]) {
      expect(reason(webp({ flags, names: [] }))).toBe('ready');
    }

    expect(reason(webp({ flags: 0, names: ['ICCP', 'EXIF', 'XMP '] }))).toBe('ready');
    expect(
      reason(frameOf({ bytes: webpOfSize({ coding: 'lossy', ...SIZE }), mediaType: 'image/webp' })),
    ).toBe('ready');
  });
});

describe('the walk is bounded by the bytes and never throws', () => {
  it('stops at a chunk that claims more than the file holds, for a PNG and a WebP', () => {
    const claims = pngWithChunks({ ...SIZE, names: [] });

    // The IHDR chunk's length, made huge: the next chunk would be far past the end.
    new DataView(claims.buffer).setUint32(8, 0xff_ff_ff_f0);
    expect(() => frameIsAnimated(frameOf({ bytes: claims }))).not.toThrow();
    expect(frameIsAnimated(frameOf({ bytes: claims }))).toBe(false);

    const wide = webpWithChunks({ ...SIZE, flags: 0, names: [] });

    new DataView(wide.buffer).setUint32(16, 0xff_ff_ff_f0, true);
    expect(frameIsAnimated(frameOf({ bytes: wide, mediaType: 'image/webp' }))).toBe(false);
  });

  it('reads the chunks of a file cut short, and of one with nothing after its header', () => {
    for (const cut of [0, 7, 8, 9, 20, 33, 40]) {
      const piece = pngWithChunks({ ...SIZE, names: ['acTL'] }).subarray(0, cut);

      expect(() => frameIsAnimated(frameOf({ bytes: piece }))).not.toThrow();
    }

    expect(frameIsAnimated(frameOf({ bytes: pngOfSize({ width: 2, height: 2 }) }))).toBe(false);
    expect(frameIsAnimated(frameOf({ bytes: new Uint8Array(), mediaType: 'image/webp' }))).toBe(
      false,
    );
  });

  it('does not look at a JPEG, which has no animation', () => {
    expect(frameIsAnimated({ bytes: new Uint8Array(40), mediaType: 'image/jpeg' })).toBe(false);
  });
});
