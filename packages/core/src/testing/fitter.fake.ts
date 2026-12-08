import type { AttachmentFitter, AttachmentBytes } from '../attachment/attachment.types.js';
import { PNG_1X1_BASE64 } from './images.constants.js';

/**
 * Test-only: a fitter for PNG that returns `tiles` real 1x1 PNG files named after the input, with
 * `account` as what it did. `override` replaces what `fit` does, for a fitter that fails, returns
 * nothing or returns files that do not fit.
 */
export function pngFitter(params: {
  tiles?: number;
  account?: string;
  override?: AttachmentFitter['fit'];
}): AttachmentFitter {
  const { tiles = 1, account = 'scaled to fit', override } = params;

  return {
    name: 'test.png-fitter',
    mediaTypes: ['image/png'],
    fit:
      override ??
      (({ file }) => {
        const files: AttachmentBytes[] = Array.from({ length: tiles }, (_, index) => ({
          bytes: Buffer.from(PNG_1X1_BASE64, 'base64'),
          mediaType: 'image/png',
          name: `${file.name ?? 'image'}-${index + 1}.png`,
        }));

        return Promise.resolve({ files, account });
      }),
  };
}
