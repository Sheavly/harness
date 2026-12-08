import { describe, expect, it } from 'vitest';
import { AttachmentError } from '../../errors/attachment.errors.js';
import { jpegHeader, pngHeader } from '../../testing/images.fake.js';
import { imageAttachmentType } from '../image-attachment.utils.js';

const size = { width: 640, height: 480 };
const type = imageAttachmentType();

function refusal(run: () => unknown): AttachmentError {
  try {
    run();
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError) return caughtError;
  }

  throw new Error('expected an AttachmentError');
}

describe('the image attachment type', () => {
  it('takes the formats every vision model takes, and has no text form', () => {
    expect(type.mediaTypes).toEqual(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
    expect(type).not.toHaveProperty('toText');
  });

  it('keeps the size read from the bytes when they are the type given', () => {
    expect(type.inspect({ bytes: pngHeader(size), mediaType: 'image/png' })).toEqual(size);
  });

  it('refuses bytes that are another image than the type given, naming both', () => {
    const failure = refusal(() =>
      type.inspect({ bytes: jpegHeader(size), mediaType: 'image/png' }),
    );

    expect(failure.reason).toBe('invalid_attachment');
    expect(failure.message).toContain('image/jpeg');
    expect(failure.message).toContain('image/png');
  });

  it('refuses a tall screenshot past 8000 pixels, and tells the sender the limit and the fix', () => {
    const failure = refusal(() =>
      type.inspect({ bytes: pngHeader({ width: 1_200, height: 9_000 }), mediaType: 'image/png' }),
    );

    expect(failure.reason).toBe('invalid_attachment');
    expect(failure.message).toContain('8000 pixels');
    expect(failure.message).toContain('resize or crop');
  });

  it('refuses bytes that are not an image', () => {
    const failure = refusal(() =>
      type.inspect({ bytes: Buffer.from('<svg/>'), mediaType: 'image/png' }),
    );

    expect(failure.reason).toBe('invalid_attachment');
  });
});
