// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { controlledImageLoader } from '../../testing/controlled-image-loader.fake.js';
import { drawMedia } from '../../testing/draw-media.fake.js';
import { jpegOfSize, pngOfSize, pngWithChunks } from '../../testing/frame-bytes.fake.js';
import { bytesOfKind, htmlBytes, svgBytes } from '../../testing/image-bytes.fake.js';
import { unsafeMarkupIn } from '../../testing/safe-dom.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';

const urls = useObjectUrls();
const poster = attachmentRefSchema.parse('123e4567-e89b-42d3-a456-426614174000');

/** Lets the page's own frame-rate limit pass, which runs on real time. */
const aWhile = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 45));
  });

afterEach(cleanup);

describe('a media component draws the frames of its stream as blob pictures', () => {
  it('shows its title and that the first picture is awaited, then each frame as a picture of a blob address', async () => {
    const view = drawMedia();

    expect(screen.getByText('Live view of Example')).toBeTruthy();
    expect(screen.getByText('waiting for the first picture')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();

    await view.push(1);

    const picture = document.querySelector('img.sw-media-picture');

    expect(picture?.getAttribute('src')).toBe(urls.created[0]?.url);
    expect(urls.created[0]?.url).toMatch(/^blob:/u);
    expect(urls.created[0]?.blob.type).toBe('image/png');
    expect(screen.queryByText('waiting for the first picture')).toBeNull();
    expect(unsafeMarkupIn(document.body)).toEqual([]);
    view.unmount();
  });

  it('revokes the blob address of a frame when the next one replaces it, and on unmount', async () => {
    const view = drawMedia();

    await view.push(1);
    await aWhile();
    await view.push(2);

    expect(urls.created).toHaveLength(2);
    expect(urls.revoked).toEqual([urls.created[0]?.url]);
    expect(document.querySelector('img')?.getAttribute('src')).toBe(urls.created[1]?.url);

    view.unmount();

    expect(urls.live()).toEqual([]);
    expect(urls.revoked).toHaveLength(2);
  });

  it('keeps the memory and the work bounded: forty frames in one turn draw one picture, the newest', async () => {
    const view = drawMedia();

    await view.push(0);
    await act(async () => {
      for (let seq = 1; seq <= 40; seq += 1) {
        view.sources.frames[0]?.push({
          header: {
            stream: 'camera.page',
            seq,
            mediaType: 'image/jpeg',
            width: 8,
            height: 8,
            at: 1_700_000_000_000 + seq,
          },
          bytes: jpegOfSize({ width: 8, height: 8 }),
        });
      }

      await new Promise((resolve) => setTimeout(resolve, 80));
    });

    // The first frame, and at most a couple of the others: never forty.
    expect(urls.created.length).toBeLessThanOrEqual(3);
    expect(urls.created.at(-1)?.blob.type).toBe('image/jpeg');
    expect(urls.live()).toHaveLength(1);
    view.unmount();
  });

  it('draws the poster before the first frame, from a blob the page checked, and the frame over it after', async () => {
    const { loader, calls } = controlledImageLoader();
    const view = drawMedia({ loader, media: { poster } });

    // The first draw is the plain section, which loads the poster too, until the session mounts.
    await act(async () => {
      for (const call of calls) {
        call.answer({ bytes: bytesOfKind({ kind: 'png' }), mediaType: 'image/png' });
      }

      await Promise.resolve();
    });

    expect(document.querySelector('img[data-state="poster"]')).not.toBeNull();
    expect(urls.live()).toHaveLength(1);

    await view.push(1);

    expect(document.querySelector('img[data-state="live"]')).not.toBeNull();
    view.unmount();
    expect(urls.live()).toEqual([]);
  });
});

describe('a frame the page cannot vouch for is never drawn', () => {
  it.each([
    ['HTML said to be a PNG', htmlBytes()],
    ['an SVG said to be a PNG', svgBytes()],
  ])(
    'draws nothing for %s, which the runtime refuses before the page sees it',
    async (_name, bytes) => {
      const view = drawMedia();

      await view.push(1, bytes);

      expect(document.querySelector('img')).toBeNull();
      expect(urls.created).toEqual([]);
      expect(unsafeMarkupIn(document.body)).toEqual([]);
      view.unmount();
    },
  );

  it.each([
    [
      'a PNG whose header claims 60,000 by 60,000 pixels',
      pngOfSize({ width: 60_000, height: 60_000 }),
      'too large',
    ],
    [
      'a PNG whose header is cut',
      pngOfSize({ width: 4, height: 4 }).subarray(0, 18),
      'size cannot be read',
    ],
    [
      'an animated PNG',
      pngWithChunks({ width: 4, height: 4, names: ['acTL', 'fcTL'] }),
      'animated pictures are not shown',
    ],
  ])(
    'refuses %s, says so in the page’s own words and makes no address',
    async (_name, bytes, words) => {
      const view = drawMedia();

      await view.push(1, bytes);

      expect(document.querySelector('img')).toBeNull();
      expect(
        screen.getByText(new RegExp(`a picture of the live view was not shown: .*${words}`, 'u')),
      ).toBeTruthy();
      expect(urls.created).toEqual([]);
      expect(unsafeMarkupIn(document.body)).toEqual([]);
      view.unmount();
    },
  );

  it('draws what a hostile title and stream say as text, and loads nothing from them', async () => {
    const view = drawMedia({ media: { alt: '<img src=x onerror=alert(1)>\u202eevil' } });

    await view.push(1);

    expect(document.querySelectorAll('img')).toHaveLength(1);
    expect(document.querySelector('img')?.getAttribute('src')).toMatch(/^blob:/u);
    expect(unsafeMarkupIn(document.body)).toEqual([]);
    view.unmount();
  });
});

describe('the view says where its stream stands', () => {
  it('says the live view has ended or was lost, and keeps the last picture', async () => {
    const ended = drawMedia();

    await ended.push(1);
    await act(async () => {
      ended.sources.frames[0]?.end();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(screen.getByText('the live view has ended')).toBeTruthy();
    expect(document.querySelector('img')).not.toBeNull();
    ended.unmount();
    cleanup();

    const lost = drawMedia();

    await lost.push(1);
    await act(async () => {
      lost.sources.frames[0]?.fail(new Error('secret path /home/me'));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(screen.getByText('the live view was lost')).toBeTruthy();
    expect(document.body.textContent).not.toContain('secret path');
    lost.unmount();
  });

  it('is not live for a view the page does not hold a stream of: the title, the poster and the line that says so', async () => {
    const view = drawMedia({ media: { source: { kind: 'frames', stream: 'other.page' } } });

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('live view not available here')).toBeTruthy();
    expect(view.sources.frames).toHaveLength(0);
    view.unmount();
  });
});

describe('only a media component is ever a live view', () => {
  it('draws a section as a section, whatever its id: also one named like the media component of another view', async () => {
    const view = drawMedia({
      beside: [
        {
          type: 'section',
          id: 'notes',
          title: 'Notes',
          collapsible: 'open',
          children: [{ type: 'text', content: 'plain note' }],
        },
        { type: 'section', title: 'Other', children: [{ type: 'text', content: 'second note' }] },
      ],
    });

    view.addView('more', {
      type: 'section',
      id: 'page',
      title: 'Same id',
      children: [{ type: 'text', content: 'third note' }],
    });
    await view.push(1);

    expect(screen.getAllByRole('button', { name: /live picture/u })).toHaveLength(1);
    expect(screen.getByRole('button', { name: /Notes/u }).getAttribute('aria-expanded')).toBe(
      'true',
    );

    for (const note of ['plain note', 'second note', 'third note']) {
      expect(screen.getByText(note)).toBeTruthy();
    }

    expect(screen.getByRole('heading', { name: 'Same id' })).toBeTruthy();
    // One stream followed, one picture made: the sections opened no session.
    expect(view.sources.frames).toHaveLength(1);
    expect(urls.created).toHaveLength(1);
    view.unmount();
  });

  it('draws a media component live where a stack holds it beside a list', async () => {
    const view = drawMedia({
      beside: [{ type: 'list', items: [{ type: 'text', content: 'an item' }] }],
    });

    await view.push(1);

    expect(screen.getAllByRole('button', { name: /live picture/u })).toHaveLength(1);
    expect(screen.getByText('an item')).toBeTruthy();
    view.unmount();
  });
});
