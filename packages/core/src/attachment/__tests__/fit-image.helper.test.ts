import { describe, expect, it, vi } from 'vitest';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_FACT_TEXT_CHARS,
} from '@sheavly/protocol/attachment/attachment.constants';
import { AttachmentError } from '../../errors/attachment.errors.js';
import { pngFitter } from '../../testing/fitter.fake.js';
import { pngHeader } from '../../testing/images.fake.js';
import { AttachmentFitters } from '../attachment-fitters.service.js';
import { FIT_TIMEOUT_MS, MAX_FITTED_FILES } from '../attachment.constants.js';
import type { AttachmentBytes, AttachmentFitter, FittedFiles } from '../attachment.types.js';
import { fitImage } from '../fit-image.helper.js';

const MAX_SIDE = 2_000;
const tall: AttachmentBytes = {
  bytes: pngHeader({ width: 1_200, height: 9_000 }),
  mediaType: 'image/png',
  name: 'page.png',
};
const fitting = (fitter: AttachmentFitter) => ({
  fitters: new AttachmentFitters([fitter]),
  maxImageSide: MAX_SIDE,
});

/**
 * `AbortSignal.timeout` runs on a native timer that fake timers do not move, so a test makes the
 * deadline its own: the fitter's deadline is a signal the test aborts with `expire`. `asked` holds
 * the delays the code asked for.
 */
function stubbedDeadline() {
  const controller = new AbortController();
  const asked: number[] = [];
  const spy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((delay) => {
    asked.push(delay);

    return controller.signal;
  });

  return {
    asked,
    expire: () => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')),
    restore: () => spy.mockRestore(),
  };
}

async function refusal(promise: Promise<unknown>): Promise<AttachmentError> {
  try {
    await promise;
  } catch (caughtError) {
    if (caughtError instanceof AttachmentError) return caughtError;
  }

  throw new Error('expected an AttachmentError');
}

describe('fitImage: when it leaves the file as it is', () => {
  it('does nothing without a limit, for an image within it, for a media type no fitter takes', async () => {
    const small = { ...tall, bytes: pngHeader({ width: 100, height: MAX_SIDE }) };
    const pdf = { bytes: tall.bytes, mediaType: 'application/pdf' };
    const fit = fitting(pngFitter({}));

    expect(await fitImage({ fit: undefined, file: tall })).toEqual({ files: [tall] });
    expect(await fitImage({ fit, file: small })).toEqual({ files: [small] });
    expect(await fitImage({ fit, file: pdf })).toEqual({ files: [pdf] });
  });

  it('does nothing for bytes that are not an image, whatever the media type says', async () => {
    const lie = { bytes: Buffer.from('<svg/>'), mediaType: 'image/png' };

    expect(await fitImage({ fit: fitting(pngFitter({})), file: lie })).toEqual({ files: [lie] });
  });
});

describe('fitImage: an image past the limit', () => {
  it('becomes what the fitter makes of it, with what it did', async () => {
    const fitted = await fitImage({
      fit: fitting(pngFitter({ tiles: 3, account: 'split into 3 images' })),
      file: tall,
    });

    expect(fitted.files.map((file) => file.name)).toEqual([
      'page.png-1.png',
      'page.png-2.png',
      'page.png-3.png',
    ]);
    expect(fitted.account).toBe('split into 3 images');
  });

  it('keeps an account no longer than a fact may be', async () => {
    const fitted = await fitImage({
      fit: fitting(pngFitter({ account: 'x'.repeat(MAX_FACT_TEXT_CHARS + 50) })),
      file: tall,
    });

    expect(fitted.account).toHaveLength(MAX_FACT_TEXT_CHARS);
  });

  it('is told the limit, so it fits the image to the model in use', async () => {
    const seen: number[] = [];
    const fitter = pngFitter({
      override: ({ maxImageSide }) => {
        seen.push(maxImageSide);

        return Promise.resolve({ files: [], account: 'none' });
      },
    });

    await refusal(fitImage({ fit: fitting(fitter), file: tall }));
    expect(seen).toEqual([MAX_SIDE]);
  });
});

describe('fitImage: a fitter that cannot do it', () => {
  const fails = (override: AttachmentFitter['fit']) =>
    refusal(fitImage({ fit: fitting(pngFitter({ override })), file: tall }));

  it.each([
    ['says it cannot', () => Promise.resolve(undefined)],
    ['returns no file', () => Promise.resolve({ files: [], account: 'nothing' })],
    [
      `returns more than ${MAX_FITTED_FILES} files`,
      () =>
        Promise.resolve({
          files: Array.from({ length: MAX_FITTED_FILES + 1 }, () => tall),
          account: 'too many',
        }),
    ],
    ['returns a file still past the limit', () => Promise.resolve({ files: [tall], account: 'x' })],
    ['throws', () => Promise.reject(new Error('decoder crashed at /srv/secret'))],
    [
      'throws an AttachmentError of its own',
      () =>
        Promise.reject(
          new AttachmentError({ reason: 'not_found', message: 'secret at /srv/secret' }),
        ),
    ],
    [
      'returns files that are not a list',
      () => Promise.resolve({ files: 'x', account: 'x' } as unknown as FittedFiles),
    ],
    [
      'returns bytes that are not an image',
      () =>
        Promise.resolve({
          files: [{ bytes: Buffer.from('<svg/>'), mediaType: 'image/png' }],
          account: 'x',
        }),
    ],
    [
      'returns an image under another media type than its header names',
      () =>
        Promise.resolve({
          files: [{ bytes: pngHeader({ width: 10, height: 10 }), mediaType: 'image/jpeg' }],
          account: 'x',
        }),
    ],
    [
      'returns a file with a name the protocol refuses',
      () =>
        Promise.resolve({
          files: [
            { bytes: pngHeader({ width: 10, height: 10 }), mediaType: 'image/png', name: '../x' },
          ],
          account: 'x',
        }),
    ],
  ])('refuses the image when it %s, and says what to do', async (_, override) => {
    const failure = await fails(override);

    expect(failure.reason).toBe('invalid_attachment');
    expect(failure.message).toContain(`longer than ${MAX_SIDE} pixels`);
    expect(failure.message).toContain('Resize or crop it');
    expect(failure.message).not.toContain('secret');
  });

  it('passes an abort through as the abort, not as a refusal of the image, whatever the fitter threw', async () => {
    const controller = new AbortController();
    const fit = fitting(
      pngFitter({
        override: () => {
          controller.abort(new Error('stopped'));

          return Promise.reject(new Error('aborted inside, at /srv/secret'));
        },
      }),
    );

    await expect(fitImage({ fit, file: tall, signal: controller.signal })).rejects.toThrow(
      'stopped',
    );
  });

  it('does not wait for a fitter that ignores its signal: the caller’s abort ends the wait', async () => {
    const controller = new AbortController();
    const fit = fitting(pngFitter({ override: () => new Promise(() => undefined) }));
    const pending = fitImage({ fit, file: tall, signal: controller.signal });

    controller.abort(new Error('the request went away'));
    await expect(pending).rejects.toThrow('the request went away');
  });

  it('stops a fitter that never settles after FIT_TIMEOUT_MS, as a refusal of the image, not an abort', async () => {
    const deadline = stubbedDeadline();

    try {
      const fit = fitting(pngFitter({ override: () => new Promise(() => undefined) }));
      const pending = refusal(fitImage({ fit, file: tall }));

      deadline.expire();

      const failure = await pending;

      expect(deadline.asked).toEqual([FIT_TIMEOUT_MS]);
      expect(failure.reason).toBe('invalid_attachment');
      expect(failure.message).toContain('Resize or crop it');
    } finally {
      deadline.restore();
    }
  });

  it('gives the fitter a signal that aborts at the deadline, so a cooperative one can stop', async () => {
    const deadline = stubbedDeadline();

    try {
      let seen: AbortSignal | undefined;
      const fit = fitting(
        pngFitter({
          override: ({ signal }) => {
            seen = signal;

            return new Promise(() => undefined);
          },
        }),
      );
      const pending = refusal(fitImage({ fit, file: tall }));

      await Promise.resolve();
      expect(seen?.aborted).toBe(false);
      deadline.expire();
      expect(seen?.aborted).toBe(true);
      await pending;
    } finally {
      deadline.restore();
    }
  });

  it('refuses the image, and leaves no unhandled rejection at the deadline, when the fitter throws before its first await', async () => {
    const deadline = stubbedDeadline();
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);

    process.on('unhandledRejection', listener);

    try {
      const fit = fitting(
        pngFitter({
          override: () => {
            throw new Error('threw at once');
          },
        }),
      );

      await refusal(fitImage({ fit, file: tall }));
      deadline.expire();
      // Unhandled rejections surface after the microtasks and a turn of the event loop.
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', listener);
      deadline.restore();
    }
  });

  it('refuses a returned file past what one file may hold, before copying it', async () => {
    const huge = new Uint8Array(MAX_ATTACHMENT_BYTES + 1);

    huge.set(pngHeader({ width: 10, height: 10 }));

    const fit = fitting(
      pngFitter({
        override: () =>
          Promise.resolve({ files: [{ bytes: huge, mediaType: 'image/png' }], account: 'x' }),
      }),
    );

    await refusal(fitImage({ fit, file: tall }));
  });
});

describe('fitImage: what it hands on', () => {
  it('is a copy of the bytes the fitter returned, so keeping the buffer changes nothing', async () => {
    const kept = pngHeader({ width: 10, height: 10 });
    const fit = fitting(
      pngFitter({
        override: () =>
          Promise.resolve({ files: [{ bytes: kept, mediaType: 'image/png' }], account: 'ok' }),
      }),
    );
    const fitted = await fitImage({ fit, file: tall });

    expect(fitted.files[0]?.bytes).not.toBe(kept);
    expect(Buffer.from(fitted.files[0]?.bytes ?? [])).toEqual(kept);
  });

  it('keeps the account as one clean line, and none when it holds no text', async () => {
    const withAccount = (account: unknown) =>
      fitImage({
        fit: fitting(
          pngFitter({
            override: () =>
              Promise.resolve({
                files: [{ bytes: pngHeader({ width: 10, height: 10 }), mediaType: 'image/png' }],
                account: account as string,
              }),
          }),
        ),
        file: tall,
      });

    expect((await withAccount('scaled\nto <fit>\u202e now')).account).toBe('scaled to ‹fit> now');
    expect(await withAccount('   ')).not.toHaveProperty('account');
    expect(await withAccount(42)).not.toHaveProperty('account');
  });
});
