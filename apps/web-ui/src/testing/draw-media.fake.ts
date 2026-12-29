import { createElement, type ReactNode } from 'react';
import { act, render, screen } from '@testing-library/react';
import { UiRuntimeProvider } from '@sheavly/ui-react/provider/provider.helper';
import { Surface } from '@sheavly/ui-react/surface/surface.helper';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { fakeActionPort } from '@sheavly/ui-runtime/testing/action-port.fake';
import { mediaComponent } from '@sheavly/ui-runtime/testing/conformance-media.fake';
import { fakeTimers } from '@sheavly/ui-runtime/testing/fake-timers.fake';
import { settleFrames } from '@sheavly/ui-runtime/testing/frame-builders.fake';
import { fakeSourcePort } from '@sheavly/ui-runtime/testing/source-port.fake';
import { entryEvent, putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { ApprovalsWaitingContext } from '../catalogue/approvals-waiting.helper.js';
import type { KeptFrames } from '../catalogue/catalogue.types.js';
import { KeptFramesContext } from '../catalogue/kept-frames.helper.js';
import { ViewFrame } from '../catalogue/view-frame.component.js';
import { webCatalogue } from '../catalogue/web-catalogue.utils.js';
import { ImageLoaderProvider } from '../images/image-loader.helper.js';
import type { ImageLoader } from '../images/images.types.js';
import { webCapabilities } from '../views/web-capabilities.utils.js';
import { CAMERA_STREAM } from './draw-media.constants.js';
import { pngOfSize } from './frame-bytes.fake.js';

/** Where the picture is on the screen of a jsdom page, which has no layout: 200 by 100 at the corner. */
const PICTURE_RECT = {
  left: 0,
  top: 0,
  width: 200,
  height: 100,
  right: 200,
  bottom: 100,
  x: 0,
  y: 0,
};

/**
 * Test-only: the page's own `webCatalogue` and frame, in a runtime that announces what the page
 * announces, drawing one view of the extension `camera` that holds a media component bound to
 * `CAMERA_STREAM`. The frames port, the action port and the clock are the test's: `push` sends a
 * frame as the client would, `batches` lists what the action received, and `settle` lets the
 * runtime's 50 ms window pass. `media` changes the component, `loader` gives the images a loader and
 * `approvals` is what the conversation page would put in the context.
 */
export function drawMedia(
  params: {
    media?: Record<string, unknown>;
    loader?: ImageLoader;
    approvals?: number;
    withActions?: boolean;
    /** Components the view holds beside the media one, in a stack: the media component is then not its root. */
    beside?: object[];
    /** What the conversation's page keeps of each stream across a change of layout; none keeps nothing. */
    kept?: KeptFrames;
  } = {},
) {
  const { media = {}, loader, approvals = 0, withActions = true, beside, kept } = params;
  const driver = fakeViewFeed();
  const timers = fakeTimers();
  const sources = fakeSourcePort();
  const actions = fakeActionPort();
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: webCapabilities(),
    sources: sources.port,
    timers,
    ...(withActions && { actions: actions.port }),
  });
  const root = (more: Record<string, unknown>) => {
    const picture = mediaComponent({ source: { kind: 'frames', stream: CAMERA_STREAM }, ...more });

    return beside ? { type: 'stack', id: 'root', children: [picture, ...beside] } : picture;
  };
  const element = (waiting: number): ReactNode => {
    const surface = createElement(Surface, { name: 'transcript' });
    const loaded = loader
      ? createElement(ImageLoaderProvider, { value: loader }, surface)
      : surface;

    return createElement(
      UiRuntimeProvider,
      { runtime, catalogue: webCatalogue, frame: ViewFrame },
      createElement(
        KeptFramesContext,
        { value: kept },
        createElement(ApprovalsWaitingContext, { value: waiting }, loaded),
      ),
    );
  };

  driver.emit(entryEvent(putEntry({ owner: 'camera', root: root(media) })));

  const drawn = render(element(approvals));

  return {
    runtime,
    timers,
    sources,
    actions,
    /** The picture, which is one button; its place on the screen is fixed so a position can be measured. */
    stage: (): HTMLElement => {
      const stage = screen.getByRole('button', { name: /live picture/u });

      stage.getBoundingClientRect = () => ({ ...PICTURE_RECT, toJSON: () => PICTURE_RECT });

      return stage;
    },
    /** Sends a PNG of 4 by 4 (or `bytes`) as the frame `seq` of the stream, and lets the page draw it. */
    push: async (seq: number, bytes = pngOfSize({ width: 4, height: 4 })) => {
      await act(async () => {
        await settleFrames();
        sources.frames[0]?.push({
          header: {
            stream: CAMERA_STREAM,
            seq,
            mediaType: 'image/png',
            width: 4,
            height: 4,
            at: 1_700_000_000_000 + seq,
          },
          bytes,
        });
        await settleFrames();
      });
    },
    /** Lets the runtime's batching window pass, so what was typed or moved is sent. */
    settle: async () => {
      await act(async () => {
        timers.advance(100);
        await settleFrames();
      });
    },
    /** Every event the action received, in order, and every call. */
    inputs: () =>
      actions.sent.flatMap((call) => (call.by === 'extension' ? (call.body.input ?? []) : [])),
    calls: () => actions.sent,
    waiting: (count: number) => {
      drawn.rerender(element(count));
    },
    /** Puts another view of the same extension, under its own key, beside the first. */
    addView: (key: string, other: unknown) => {
      act(() => {
        driver.emit(entryEvent(putEntry({ owner: 'camera', key, root: other, order: 20 })));
      });
    },
    /** Publishes the next revision of the view. */
    put: (more: Record<string, unknown>, rev: number) => {
      act(() => {
        driver.emit(entryEvent(putEntry({ owner: 'camera', root: root(more), rev })));
      });
    },
    unmount: () => {
      drawn.unmount();
      runtime.close();
    },
  };
}

/**
 * Test-only: a click on `target` that the browser would call the user's: jsdom marks an event it
 * makes itself as trusted, which a click the test dispatches is not, and a label passes its click on
 * to the control it labels the way a browser does.
 */
export function userClick(target: HTMLElement): void {
  const label = document.createElement('label');

  target.id = target.id || 'media-stage-under-test';
  label.htmlFor = target.id;
  document.body.append(label);
  act(() => {
    label.click();
  });
  label.remove();
}

/**
 * Test-only: a view with a frame drawn and the keyboard captured by the user's own click, and the
 * picture's button, which says so (`aria-pressed`) or fails the test.
 */
export async function drawCaptured() {
  const view = drawMedia();

  await view.push(1);

  const stage = view.stage();

  userClick(stage);

  if (stage.getAttribute('aria-pressed') !== 'true') throw new Error('the click did not capture');

  return { view, stage };
}
