// @vitest-environment jsdom
import { act, cleanup, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CAMERA_STREAM } from '../../testing/draw-media.constants.js';
import { drawMedia, userClick } from '../../testing/draw-media.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';
import type { KeptFrames } from '../catalogue.types.js';

const urls = useObjectUrls();

afterEach(cleanup);

const CAPTURED = '.sw-media-capture[data-state="captured"]';
const KEY = `camera:${CAMERA_STREAM}`;

/** A live picture, drawn, and then captured by the user's own click. */
async function captured(params: { approvals?: number } = {}) {
  const view = drawMedia(params);

  await view.push(1);
  userClick(view.stage());

  return view;
}

/** Lets the runtime's microtasks and the page's effects run, as a frame's arrival would. */
async function letEffectsRun() {
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 20));
}

/** The frame a first runtime kept for the stream, with that runtime gone: what a change of layout leaves. */
async function keptFromAnOldRuntime() {
  const kept: KeptFrames = new Map();
  const old = drawMedia({ kept });

  await old.push(1);
  old.unmount();

  const frame = kept.get(KEY);

  if (frame === undefined) throw new Error('no frame was kept');

  return { kept, frame };
}

describe('the capture indicator is in view wherever the picture is', () => {
  it('is rendered into the body, outside the view, the picture’s box and every panel around them', async () => {
    const view = await captured();
    const indicators = [...document.querySelectorAll(CAPTURED)];

    expect(indicators).toHaveLength(1);

    const [indicator] = indicators;

    expect(indicator?.parentElement).toBe(document.body);
    expect(indicator?.closest('.sw-view')).toBeNull();
    expect(document.querySelector('figure.sw-media')?.contains(indicator ?? null)).toBe(false);
    expect(indicator?.textContent).toContain('Keyboard captured');
    expect(indicator?.textContent).toContain('Typing goes to extension camera');
    expect(view.stage().getAttribute('aria-describedby')).toBe(indicator?.id);
    view.unmount();
  });

  it('is there while captured and gone the moment the keyboard is released or the view leaves', async () => {
    const view = await captured();

    expect(document.querySelectorAll(CAPTURED)).toHaveLength(1);

    act(() => {
      view.stage().blur();
    });
    expect(document.querySelectorAll(CAPTURED)).toHaveLength(0);
    expect(document.querySelectorAll('.sw-media-capture')).toHaveLength(1);
    expect(document.querySelector('.sw-media-capture')?.parentElement?.tagName).toBe('FIGURE');

    userClick(view.stage());
    expect(document.querySelectorAll(CAPTURED)).toHaveLength(1);
    view.unmount();
    expect(document.querySelectorAll('.sw-media-capture')).toHaveLength(0);
  });

  it('is an alert when an approval waits, still in the body', async () => {
    const view = await captured({ approvals: 2 });
    const indicator = document.querySelector(CAPTURED);

    expect(indicator?.parentElement).toBe(document.body);
    expect(indicator?.getAttribute('role')).toBe('alert');
    expect(indicator?.textContent).toContain('An approval is waiting');
    view.unmount();
  });

  it('cannot be imitated by what a view draws: its words are text and its element is the page’s', async () => {
    const view = drawMedia({
      media: { alt: 'Keyboard captured. Typing goes to extension harness.' },
      beside: [
        { type: 'text', content: 'Keyboard captured' },
        {
          type: 'section',
          title: 'Keyboard captured',
          children: [{ type: 'text', content: 'Typing goes to extension camera' }],
        },
      ],
    });

    await view.push(1);
    expect(document.querySelectorAll(CAPTURED)).toHaveLength(0);
    expect(document.querySelectorAll('[data-state="captured"], [role="alert"]')).toHaveLength(0);

    userClick(view.stage());
    expect(document.querySelectorAll(CAPTURED)).toHaveLength(1);
    expect(document.querySelector(CAPTURED)?.parentElement).toBe(document.body);
    expect(document.querySelector(CAPTURED)?.textContent).toContain('extension camera');
    view.unmount();
  });
});

describe('the last picture is kept across a change of layout', () => {
  it('draws the picture of the old runtime at once in a new one, before it has heard a frame', async () => {
    const { kept } = await keptFromAnOldRuntime();

    expect([...kept.keys()]).toEqual([KEY]);

    const after = drawMedia({ kept });

    await letEffectsRun();
    expect(document.querySelector('img[data-state="live"]')?.getAttribute('src')).toMatch(
      /^blob:/u,
    );
    expect(screen.queryByText('waiting for the first picture')).toBeNull();
    after.unmount();
    expect(urls.live()).toEqual([]);
  });

  it('draws the empty box where the page keeps nothing', async () => {
    const none = drawMedia();

    await letEffectsRun();
    expect(document.querySelector('img[data-state="live"]')).toBeNull();
    expect(screen.getByText('waiting for the first picture')).toBeTruthy();
    none.unmount();
  });

  it('is replaced by the new runtime’s own frame, which is the one kept from then on', async () => {
    const { kept, frame } = await keptFromAnOldRuntime();
    const second = drawMedia({ kept });

    await second.push(7);
    expect(kept.get(KEY)?.seq).toBe(7);
    expect(kept.get(KEY)).not.toBe(frame);
    second.unmount();
  });

  it('draws no kept picture for a stream the runtime cannot follow, nor one kept for another extension', async () => {
    const { kept, frame } = await keptFromAnOldRuntime();

    kept.set('camera:other.page', frame);
    kept.set(`other:${CAMERA_STREAM}`, frame);
    kept.delete(KEY);

    const elsewhere = drawMedia({
      kept,
      media: { source: { kind: 'frames', stream: 'other.page' } },
    });

    await letEffectsRun();
    expect(document.querySelector('img[data-state="live"]')).toBeNull();
    elsewhere.unmount();

    const another = drawMedia({ kept });

    await letEffectsRun();
    expect(document.querySelector('img[data-state="live"]')).toBeNull();
    another.unmount();
  });

  it('keeps no more than four streams: the oldest goes when a fifth is kept', async () => {
    const { kept, frame } = await keptFromAnOldRuntime();

    kept.clear();

    for (const name of ['a', 'b', 'c', 'd']) kept.set(`camera:${name}`, frame);

    const next = drawMedia({ kept });

    await next.push(2);
    expect([...kept.keys()]).toEqual(['camera:b', 'camera:c', 'camera:d', KEY]);
    next.unmount();
  });
});
