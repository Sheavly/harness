// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { until } from '@sheavly/testing/wait/until.fake';
import { afterEach, describe, expect, it } from 'vitest';
import { LIVE_CONTENT_TYPE } from '@sheavly/protocol/live/live.constants';
import { UiRuntimeProvider } from '@sheavly/ui-react/provider/provider.helper';
import { Surface } from '@sheavly/ui-react/surface/surface.helper';
import { mediaComponent } from '@sheavly/ui-runtime/testing/conformance-media.fake';
import { entryEvent, putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { ViewFrame } from '../../catalogue/view-frame.component.js';
import { webCatalogue } from '../../catalogue/web-catalogue.utils.js';
import { CAMERA_ACTION, CAMERA_STREAM } from '../../testing/draw-media.constants.js';
import { userClick } from '../../testing/draw-media.fake.js';
import { pngOfSize } from '../../testing/frame-bytes.fake.js';
import { gatewayClientOf } from '../../testing/gateway-client.fake.js';
import { liveFrameBytes } from '../../testing/live-backend.fake.js';
import { installPageEnvironment } from '../../testing/conversation-page.fake.js';
import { SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { useLoggedInGateway } from '../../testing/use-gateway-fixture.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';
import { createWebRuntime } from '../create-web-runtime.helper.js';

// The page's own code under jsdom, over the real client and the real gateway, against a backend
// that plays an extension with a live view: it streams frames on `QUERY /live` and takes what the
// user does through the action its view declares. A test extension that is only an HTTP server
// proves the page's half: what is asked of the extension, in what shape, and nothing else.
const gateway = useLoggedInGateway();
const urls = useObjectUrls();
const STREAM = CAMERA_STREAM;
const ACTION = `/conversations/${SCRIPTED_ID}/extensions/camera/${CAMERA_ACTION}`;
const MODS = { shift: false, ctrl: false, alt: false, meta: false };

afterEach(cleanup);

/** The extension: frames out on the live route (more as the test sends them), batches in on its action. */
function playExtension() {
  const { backend } = gateway.current();
  const batches: { input: { t: string; [key: string]: unknown }[]; component: string }[] = [];
  const open: { write: (bytes: Uint8Array) => void; closed: () => boolean }[] = [];

  backend.handle(({ request, response, record }) => {
    if (record.method === 'QUERY' && record.url.endsWith('/live')) {
      response.writeHead(200, { 'content-type': LIVE_CONTENT_TYPE });
      open.push({
        write: (bytes) => response.write(bytes),
        closed: () => response.destroyed || record.aborted,
      });

      return;
    }

    request.on('end', () => {
      if (record.method === 'POST' && record.url === ACTION) {
        batches.push(JSON.parse(backend.bodyOf(record).toString()) as (typeof batches)[number]);
      }

      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{}');
    });
  });

  return {
    batches,
    inputs: () => batches.flatMap((batch) => batch.input),
    frame: (seq: number) =>
      open[0]?.write(
        liveFrameBytes({
          stream: STREAM,
          seq,
          payload: pngOfSize({ width: 4, height: 4, length: 64 + seq }),
        }),
      ),
    watching: () => open.length > 0 && open.some((stream) => !stream.closed()),
    left: () => open.length > 0 && open.every((stream) => stream.closed()),
  };
}

/** The page: a runtime over the gateway's client, drawing the extension's one view with `media` in it. */
function drawPage() {
  const { client } = gatewayClientOf({ fixture: gateway.current(), cookie: gateway.cookie() });
  const driver = fakeViewFeed();
  const runtime = createWebRuntime({
    client,
    id: SCRIPTED_ID,
    feed: driver.feed,
    widthClass: 'medium',
  });
  const root = mediaComponent({ source: { kind: 'frames', stream: STREAM } });

  driver.emit(entryEvent(putEntry({ owner: 'camera', root })));

  const page = render(
    createElement(
      UiRuntimeProvider,
      { runtime, catalogue: webCatalogue, frame: ViewFrame },
      createElement(Surface, { name: 'transcript' }),
    ),
  );

  return {
    stage: () => {
      const stage = screen.getByRole('button', { name: /live picture/u });

      stage.getBoundingClientRect = () => new DOMRect(0, 0, 200, 100);

      return stage;
    },
    leave: () => {
      page.unmount();
      runtime.close();
    },
  };
}

/** The extension and the page, with the first frame drawn: what every test here starts from. */
async function liveWorld() {
  const restore = installPageEnvironment();
  const extension = playExtension();
  const page = drawPage();

  await until(() => extension.watching());
  extension.frame(1);
  await until(() => document.querySelector('img[data-state="live"]') !== null);

  return { restore, extension, page };
}

/** A press or a release of the main button in the middle of the 200 by 100 picture. */
function pointerAtCentre(params: {
  stage: HTMLElement;
  type: 'pointerDown' | 'pointerUp';
  buttons: number;
}) {
  const { stage, type, buttons } = params;

  fireEvent[type](stage, { clientX: 100, clientY: 50, button: 0, buttons, pointerId: 1 });
}

describe('a test extension streams frames to the page and gets the user’s input through its action', () => {
  it('draws each frame it streams, replacing and revoking the last, and stops its stream when the page leaves', async () => {
    const { restore, extension, page } = await liveWorld();

    try {
      const first = document.querySelector('img[data-state="live"]')?.getAttribute('src');

      expect(first).toMatch(/^blob:/u);
      await new Promise((resolve) => setTimeout(resolve, 45));
      extension.frame(2);
      // The old URL is revoked a moment before the page redraws, so each is waited for.
      await until(() => urls.revoked.length === 1);
      await until(
        () => document.querySelector('img[data-state="live"]')?.getAttribute('src') !== first,
      );

      page.leave();
      await until(() => extension.left());
      expect(urls.live()).toEqual([]);
    } finally {
      restore();
    }
  }, 30_000);

  it('receives pointer, wheel, key and text batches through the declared action, and never Escape', async () => {
    const { restore, extension, page } = await liveWorld();

    try {
      const stage = page.stage();

      pointerAtCentre({ stage, type: 'pointerDown', buttons: 1 });
      pointerAtCentre({ stage, type: 'pointerUp', buttons: 0 });
      act(() => {
        stage.dispatchEvent(
          new WheelEvent('wheel', {
            clientX: 50,
            clientY: 25,
            deltaY: 100,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      userClick(stage);
      await userEvent.keyboard('hi');
      fireEvent.paste(stage, { clipboardData: { getData: () => 'pasted' } });
      await userEvent.keyboard('{Escape}');
      await userEvent.keyboard('after');
      await until(() => extension.inputs().some((input) => input.t === 'text'));

      const inputs = extension.inputs();

      expect(inputs).toEqual([
        { t: 'pointer', phase: 'down', x: 0.5, y: 0.5, button: 0, mods: MODS },
        { t: 'pointer', phase: 'up', x: 0.5, y: 0.5, button: 0, mods: MODS },
        { t: 'wheel', x: 0.25, y: 0.25, dx: 0, dy: 100, mods: MODS },
        ...['h', 'i'].flatMap((key) => [
          { t: 'key', phase: 'down', key, code: expect.any(String) as string, mods: MODS },
          { t: 'key', phase: 'up', key, code: expect.any(String) as string, mods: MODS },
        ]),
        { t: 'text', text: 'pasted' },
      ]);
      expect(JSON.stringify(inputs)).not.toMatch(/Escape|after/u);
      expect(extension.batches.every((batch) => batch.component === 'page')).toBe(true);
      expect(extension.batches.every((batch) => batch.input.length <= 64)).toBe(true);
    } finally {
      page.leave();
      restore();
    }
  }, 30_000);
});
