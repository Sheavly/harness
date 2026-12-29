// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { frameOf, jpegOfSize, pngOfSize, webpOfSize } from '../../testing/frame-bytes.fake.js';
import { htmlBytes, svgBytes } from '../../testing/image-bytes.fake.js';
import { checkFrame } from '../frame-check.utils.js';
import { MAX_FRAME_PIXELS } from '../images.constants.js';

const refusal = (frame: ReturnType<typeof frameOf>) => {
  const checked = checkFrame(frame);

  return checked.kind === 'refused' ? checked.reason : checked.kind;
};

describe('a live frame becomes a picture only when its type, its bytes and its size pass', () => {
  it.each([
    ['image/png', pngOfSize({ width: 1280, height: 800 })],
    ['image/jpeg', jpegOfSize({ width: 1280, height: 800 })],
    ['image/webp', webpOfSize({ coding: 'lossy', width: 1280, height: 800 })],
  ] as const)(
    'accepts a %s of a size it can hold, and types the blob itself',
    (mediaType, bytes) => {
      const checked = checkFrame(frameOf({ bytes, mediaType }));

      expect(checked.kind === 'ready' && checked.blob.type).toBe(mediaType);
    },
  );

  it('refuses a type that is not one of the stream’s three: GIF, SVG, HTML, a parameter, a lie', () => {
    const png = pngOfSize({ width: 2, height: 2 });
    const odd = (mediaType: string, bytes = png) =>
      refusal(frameOf({ bytes, mediaType: mediaType as 'image/png' }));

    expect(odd('image/gif')).toBe('unsupported_type');
    expect(odd('image/svg+xml', svgBytes())).toBe('unsupported_type');
    expect(odd('text/html', htmlBytes())).toBe('unsupported_type');
    expect(odd('image/png; charset=x')).toBe('unsupported_type');
    expect(odd('IMAGE/PNG')).toBe('unsupported_type');
  });

  it('refuses bytes that are not the type they say, SVG and HTML said to be a PNG included', () => {
    expect(refusal(frameOf({ bytes: svgBytes() }))).toBe('type_mismatch');
    expect(refusal(frameOf({ bytes: htmlBytes() }))).toBe('type_mismatch');
    expect(refusal(frameOf({ bytes: jpegOfSize({ width: 2, height: 2 }) }))).toBe('type_mismatch');
    expect(
      refusal(frameOf({ bytes: pngOfSize({ width: 2, height: 2 }), mediaType: 'image/webp' })),
    ).toBe('type_mismatch');
  });

  it('refuses an empty payload and one past the 2 MiB of a frame, whatever the 8 MiB of an image', () => {
    expect(refusal(frameOf({ bytes: new Uint8Array(0) }))).toBe('empty');
    expect(
      refusal(frameOf({ bytes: pngOfSize({ width: 2, height: 2, length: MAX_LIVE_FRAME_BYTES }) })),
    ).toBe('ready');
    expect(
      refusal(
        frameOf({ bytes: pngOfSize({ width: 2, height: 2, length: MAX_LIVE_FRAME_BYTES + 1 }) }),
      ),
    ).toBe('too_big');
  });

  it('refuses a small file whose own header claims more pixels than a decoder is asked for', () => {
    const side = Math.floor(Math.sqrt(MAX_FRAME_PIXELS));

    expect(refusal(frameOf({ bytes: pngOfSize({ width: side, height: side }) }))).toBe('ready');
    expect(refusal(frameOf({ bytes: pngOfSize({ width: side + 1, height: side + 1 }) }))).toBe(
      'too_many_pixels',
    );
    expect(
      refusal(frameOf({ bytes: pngOfSize({ width: 4_000_000_000, height: 4_000_000_000 }) })),
    ).toBe('too_many_pixels');
    expect(
      refusal(
        frameOf({
          bytes: webpOfSize({ coding: 'extended', width: 16_384, height: 16_384 }),
          mediaType: 'image/webp',
        }),
      ),
    ).toBe('too_many_pixels');
  });

  it('refuses a picture whose size cannot be read, or says none, whatever the stream claimed', () => {
    expect(refusal(frameOf({ bytes: pngOfSize({ width: 0, height: 5 }) }))).toBe('unreadable_size');
    expect(refusal(frameOf({ bytes: pngOfSize({ width: 2, height: 2 }).subarray(0, 12) }))).toBe(
      'unreadable_size',
    );
  });
});
