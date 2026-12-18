// @vitest-environment jsdom
import { createElement, StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import {
  controlledImageLoader,
  throwingImageLoader,
} from '../../testing/controlled-image-loader.fake.js';
import { bytesOfKind, htmlBytes, svgBytes } from '../../testing/image-bytes.fake.js';
import { unsafeMarkupIn } from '../../testing/safe-dom.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';
import { ImageLoaderProvider } from '../../images/image-loader.helper.js';
import { MAX_IMAGE_BYTES } from '../../images/images.constants.js';
import type { ImageLoader, LoadedFile } from '../../images/images.types.js';
import { Image } from '../image.component.js';

const urls = useObjectUrls();
const first = attachmentRefSchema.parse('123e4567-e89b-42d3-a456-426614174000');
const second = attachmentRefSchema.parse('223e4567-e89b-42d3-a456-426614174000');
const imageOf = (more: Partial<ViewComponentOf<'image'>> = {}): ViewComponentOf<'image'> => ({
  type: 'image',
  attachment: first,
  alt: 'A diagram of the build',
  ...more,
});
const png: LoadedFile = { bytes: bytesOfKind({ kind: 'png' }), mediaType: 'image/png' };

function drawImage(params: {
  loader: ImageLoader | undefined;
  component?: ViewComponentOf<'image'>;
  strict?: boolean;
}) {
  const { loader, component = imageOf(), strict = false } = params;
  const context = { widthClass: 'medium', render: () => null } as const;
  const element = (next: ViewComponentOf<'image'>) => {
    const image = createElement(Image, { component: next, context });
    const provided = createElement(ImageLoaderProvider, { value: loader }, image);

    return strict ? createElement(StrictMode, null, provided) : provided;
  };
  const drawn = render(element(component));

  return { ...drawn, redraw: (next: ViewComponentOf<'image'>) => drawn.rerender(element(next)) };
}

/** Does what a test does to the loader inside `act`, then lets the promises it settles finish. */
async function settling(send: () => void): Promise<void> {
  await act(async () => {
    send();
    await Promise.resolve();
  });
}

afterEach(cleanup);

describe('an image becomes a picture only from a PNG, JPEG, GIF or WebP the page checked', () => {
  it.each([
    ['png', 'image/png'],
    ['jpeg', 'image/jpeg'],
    ['gif89', 'image/gif'],
    ['webp', 'image/webp'],
  ] as const)(
    'shows a %s as a figure of a blob address with its description twice',
    async (kind, mediaType) => {
      const { loader, calls } = controlledImageLoader();

      drawImage({ loader, component: imageOf({ size: 'small' }) });

      expect(screen.queryByRole('img')).toBeNull();
      expect(screen.getByText('loading')).toBeTruthy();

      await settling(() => {
        calls[0]?.answer({ bytes: bytesOfKind({ kind }), mediaType });
      });

      const picture = screen.getByRole('img', { name: 'A diagram of the build' });

      expect(picture.getAttribute('src')).toBe(urls.created[0]?.url);
      expect(urls.created[0]?.url).toMatch(/^blob:/u);
      expect(urls.created[0]?.blob.type).toBe(mediaType);
      expect(picture.closest('figure')?.getAttribute('data-size')).toBe('small');
      expect(picture.closest('figure')?.querySelector('figcaption')?.textContent).toBe(
        'A diagram of the build',
      );
      expect(unsafeMarkupIn(document.body)).toEqual([]);
    },
  );

  it.each([
    [
      'an SVG',
      { bytes: svgBytes(), mediaType: 'image/svg+xml' },
      'not a type of image the page shows',
    ],
    ['an SVG said to be a PNG', { bytes: svgBytes(), mediaType: 'image/png' }, 'does not match'],
    [
      'an HTML page',
      { bytes: htmlBytes(), mediaType: 'text/html' },
      'not a type of image the page shows',
    ],
    [
      'an HTML page said to be a PNG',
      { bytes: htmlBytes(), mediaType: 'image/png' },
      'does not match',
    ],
    [
      'a JPEG said to be a PNG',
      { bytes: bytesOfKind({ kind: 'jpeg' }), mediaType: 'image/png' },
      'does not match',
    ],
    ['an empty file', { bytes: new Uint8Array(0), mediaType: 'image/png' }, 'empty'],
    [
      'a file of nine MiB',
      { bytes: bytesOfKind({ kind: 'png', length: MAX_IMAGE_BYTES + 1 }), mediaType: 'image/png' },
      'too large to show',
    ],
  ])(
    'draws %s as its description and a line that says it is not shown, and makes no address',
    async (_name, file, words) => {
      const { loader, calls } = controlledImageLoader();

      drawImage({ loader });
      await settling(() => {
        calls[0]?.answer(file);
      });

      expect(screen.queryByRole('img')).toBeNull();
      expect(screen.getByText('A diagram of the build')).toBeTruthy();
      expect(document.querySelector('.sw-image-state')?.textContent).toContain(words);
      expect(document.querySelector('.sw-image-state')?.textContent).toContain('not shown');
      expect(urls.created).toEqual([]);
    },
  );

  it('says it could not be loaded, and nothing of why, when the loader rejects or throws', async () => {
    const { loader, calls } = controlledImageLoader();

    drawImage({ loader });
    await settling(() => {
      calls[0]?.fail();
    });

    expect(document.querySelector('.sw-image-state')?.textContent).toBe(
      'not shown: could not be loaded',
    );
    cleanup();
    drawImage({ loader: throwingImageLoader() });
    await settling(() => undefined);

    expect(document.querySelector('.sw-image-state')?.textContent).toBe(
      'not shown: could not be loaded',
    );
    expect(urls.created).toEqual([]);
  });

  it.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'image/png'],
    [
      'an answer whose bytes getter throws',
      Object.defineProperty({}, 'bytes', {
        get: () => {
          throw new Error('no');
        },
      }),
    ],
    ['an answer with no media type', { bytes: bytesOfKind({ kind: 'png' }) }],
    ['an array-like', { bytes: { byteLength: 9, 0: 0x89 }, mediaType: 'image/png' }],
    [
      'bytes in shared memory',
      { bytes: new Uint8Array(new SharedArrayBuffer(8)), mediaType: 'image/png' },
    ],
  ])(
    'says it could not be loaded, and never stays loading, for a loader that answers %s',
    async (_name, answer) => {
      const answering: ImageLoader = () =>
        new Promise<LoadedFile>((resolve) => {
          // The answer is whatever the loader gave, which the types cannot promise.
          Reflect.apply(resolve, undefined, [answer]);
        });

      drawImage({ loader: answering });
      await settling(() => undefined);

      expect(document.querySelector('.sw-image-state')?.textContent).toBe(
        'not shown: could not be loaded',
      );
      expect(urls.created).toEqual([]);
    },
  );

  it('stays loading, with its description, for a loader that never answers', () => {
    const { loader, calls } = controlledImageLoader();
    const drawn = drawImage({ loader });

    expect(document.querySelector('.sw-image-state')?.textContent).toBe('loading');
    expect(screen.getByText('A diagram of the build')).toBeTruthy();
    expect(calls[0]?.signal.aborted).toBe(false);

    drawn.unmount();

    expect(calls[0]?.signal.aborted).toBe(true);
    expect(urls.created).toEqual([]);
  });

  it('draws its description and says it cannot be loaded here when the page has no loader', () => {
    drawImage({ loader: undefined });

    expect(screen.getByText('A diagram of the build')).toBeTruthy();
    expect(document.querySelector('.sw-image-state')?.textContent).toBe(
      'not shown: cannot be loaded here',
    );
  });

  it('draws markup and hidden characters in a description as text, in the caption and in the alt', async () => {
    const { loader, calls } = controlledImageLoader();

    drawImage({ loader, component: imageOf({ alt: '<img src=x onerror=1>\u202eevil' }) });
    await settling(() => {
      calls[0]?.answer(png);
    });

    expect(document.querySelectorAll('img')).toHaveLength(1);
    expect(document.querySelector('img')?.getAttribute('alt')).not.toContain('\u202e');
    expect(unsafeMarkupIn(document.body)).toEqual([]);
  });
});

describe('the address of a picture lives as long as the picture, and no longer', () => {
  it('revokes the address when the image leaves the page', async () => {
    const { loader, calls } = controlledImageLoader();
    const drawn = drawImage({ loader });

    await settling(() => {
      calls[0]?.answer(png);
    });

    expect(urls.live()).toHaveLength(1);

    drawn.unmount();

    expect(urls.live()).toEqual([]);
    expect(urls.revoked).toEqual([urls.created[0]?.url]);
  });

  it('makes no address for an answer that comes after the image left the page', async () => {
    const { loader, calls } = controlledImageLoader();
    const drawn = drawImage({ loader });

    drawn.unmount();
    await settling(() => {
      calls[0]?.answer(png);
    });

    expect(urls.created).toEqual([]);
  });

  it('revokes the first address when the attachment changes, and ignores the first one’s late answer', async () => {
    const { loader, calls } = controlledImageLoader();
    const drawn = drawImage({ loader });

    await settling(() => {
      calls[0]?.answer(png);
    });
    drawn.redraw(imageOf({ attachment: second }));

    expect(urls.live()).toEqual([]);
    expect(screen.queryByRole('img')).toBeNull();
    expect(calls[1]?.attachment).toBe(second);

    await settling(() => {
      calls[1]?.answer(png);
    });

    expect(urls.live()).toEqual([urls.created[1]?.url]);
  });

  it('makes no address for the first attachment when it answers after the attachment changed', async () => {
    const { loader, calls } = controlledImageLoader();
    const drawn = drawImage({ loader });

    drawn.redraw(imageOf({ attachment: second }));
    await settling(() => {
      calls[0]?.answer(png);
      calls[1]?.answer({ bytes: bytesOfKind({ kind: 'gif87' }), mediaType: 'image/gif' });
    });

    expect(urls.created).toHaveLength(1);
    expect(urls.created[0]?.blob.type).toBe('image/gif');
    expect(calls[0]?.signal.aborted).toBe(true);
  });

  it('leaks nothing when StrictMode mounts, unmounts and mounts it again', async () => {
    const { loader, calls } = controlledImageLoader();
    const drawn = drawImage({ loader, strict: true });

    await settling(() => {
      for (const call of calls) call.answer(png);
    });

    expect(urls.live()).toHaveLength(1);
    expect(screen.getByRole('img')).toBeTruthy();

    drawn.unmount();

    expect(urls.live()).toEqual([]);
  });
});
