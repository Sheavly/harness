import { createElement, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { fakeActionPort } from '@sheavly/ui-runtime/testing/action-port.fake';
import { mediaComponent } from '@sheavly/ui-runtime/testing/conformance-media.fake';
import { fakeTimers } from '@sheavly/ui-runtime/testing/fake-timers.fake';
import { portFrame, settleFrames } from '@sheavly/ui-runtime/testing/frame-builders.fake';
import { key, pointer } from '@sheavly/ui-runtime/testing/media-events.fake';
import { fakeSourcePort } from '@sheavly/ui-runtime/testing/source-port.fake';
import { putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { MissingUiRuntimeProviderError } from '../../provider/provider.errors.js';
import { Surface } from '../../surface/surface.helper.js';
import { minimalReactCatalogue } from '../../testing/minimal-react-catalogue.fake.js';
import { inActAsync, mountElement } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { MissingViewRefError } from '../../view-ref/view-ref.errors.js';
import { useMedia } from '../media.helper.js';
import type { MediaHandle } from '../media.types.js';

const PAGE = componentIdSchema.parse('page');

/** A view with the media component `page` and a text, `probe`, that calls the hook for it. */
const view = () =>
  putEntry({
    owner: 'browser',
    root: {
      type: 'stack',
      id: 'root',
      children: [mediaComponent(), { type: 'text', id: 'probe', content: 'probe' }],
    },
  });

function mountMedia(params: { strict?: boolean; announced?: boolean } = {}) {
  const sources = fakeSourcePort();
  const actions = fakeActionPort();
  const timers = fakeTimers();
  const handles: MediaHandle[] = [];

  function Probe(): ReactNode {
    const handle = useMedia({ id: PAGE });

    handles.push(handle);

    return `seq:${String(handle.snapshot.frame.frame?.seq ?? 'none')} captured:${String(handle.snapshot.captured)} closed:${String(handle.snapshot.closed)};`;
  }

  const catalogue = defineCatalogue<ReactNode>({
    ...minimalReactCatalogue(),
    text: () => createElement(Probe),
  });
  const session = startSession({
    catalogue,
    children: createElement(Surface, { name: 'transcript' }),
    sources: sources.port,
    actions: actions.port,
    timers,
    components: params.announced === false ? [] : ['media'],
    ...(params.strict && { strict: true }),
  });
  const settle = () =>
    inActAsync(async () => {
      await settleFrames();
    });
  const latest = (): MediaHandle => {
    const handle = handles.at(-1);

    if (!handle) throw new Error('the hook was not rendered');

    return handle;
  };

  return { ...session, sources, actions, timers, settle, latest, handles };
}

describe('useMedia', () => {
  it('mounts the component of its own view, draws the newest frame and tells it apart from none', async () => {
    const { emit, settle, sources, text, handles } = mountMedia();

    emit(view());

    expect(text()).toContain('seq:none');
    expect(handles[0]?.snapshot.closed).toBe(false);

    await settle();
    sources.frames[0]?.push(portFrame({ seq: 3 }));
    await settle();

    expect(sources.frames[0]?.streams).toEqual(['browser.page']);
    expect(text()).toContain('seq:3');
  });

  it('mounts nothing when the UI did not announce media: no stream, and every gesture answers closed', async () => {
    const { emit, settle, sources, handles } = mountMedia({ announced: false });

    emit(view());
    await settle();

    expect(sources.frames).toHaveLength(0);
    expect(handles.at(-1)?.send({ input: pointer() })).toEqual({ ok: false, reason: 'closed' });
  });

  it('stops the stream and draws nothing more when the component unmounts', async () => {
    const { emit, settle, sources, unmount } = mountMedia();

    emit(view());
    await settle();
    unmount();
    await settle();

    expect(sources.frames[0]?.signal.aborted).toBe(true);
    expect(sources.frames[0]?.released()).toBe(true);
  });

  it('leaves exactly one stream open under StrictMode, which mounts and unmounts it once first', async () => {
    const { emit, settle, sources } = mountMedia({ strict: true });

    emit(view());
    await settle();

    expect(sources.frames.filter((stream) => !stream.signal.aborted)).toHaveLength(1);
  });

  it('sends the input of the user, and Escape releases the capture and goes nowhere', async () => {
    const { emit, settle, latest, timers, actions } = mountMedia();

    emit(view());
    await settle();

    expect(latest().send({ input: key({ key: 'a' }) })).toEqual({
      ok: false,
      reason: 'not_captured',
    });

    await inActAsync(() => {
      latest().capture({ via: 'click', trusted: true });

      return Promise.resolve();
    });

    expect(latest().snapshot.captured).toBe(true);

    await inActAsync(() => {
      latest().send({ input: pointer({ phase: 'down' }) });
      latest().send({ input: key({ key: 'a' }) });
      latest().send({ input: key({ key: 'Escape', code: 'Escape' }) });
      timers.advance(100);

      return Promise.resolve();
    });
    await settle();

    const events = actions.sent.flatMap((call) =>
      call.by === 'extension' ? (call.body.input ?? []) : [],
    );

    expect(events.map((event) => event.t)).toEqual(['pointer', 'key']);
    expect(latest().snapshot.captured).toBe(false);
  });

  it('draws a catalogue with no media renderer the component’s degradation, and the hook still mounts it', async () => {
    const { emit, settle, text, latest, sources } = mountMedia();

    emit(view());
    await settle();

    // The runtime kept the node for a UI that announced media; the catalogue has no renderer for
    // it, so it is drawn as it is for a UI that announced nothing, not called.
    expect(text()).toContain('## Live view of Example');
    expect(sources.frames[0]?.streams).toEqual(['browser.page']);
    expect(latest().snapshot.closed).toBe(false);
  });

  it('answers closed to a gesture before the component is mounted', () => {
    const { emit, handles } = mountMedia();

    emit(view());

    expect(handles[0]?.send({ input: pointer() })).toEqual({ ok: false, reason: 'closed' });
    expect(handles[0]?.capture({ via: 'click', trusted: true })).toEqual({
      ok: false,
      reason: 'closed',
    });
  });

  it('ends with its view: the session closes and says so', async () => {
    const { emit, settle, latest, runtime } = mountMedia();

    emit(view());
    await settle();

    await inActAsync(() => {
      runtime.close();

      return Promise.resolve();
    });

    expect(latest().snapshot.closed).toBe(true);
  });

  it('needs a provider and a frame', () => {
    function Probe(): ReactNode {
      useMedia({ id: PAGE });

      return null;
    }

    expect(() => mountElement(createElement(Probe))).toThrow(MissingUiRuntimeProviderError);

    const mount = () =>
      startSession({ catalogue: minimalReactCatalogue(), children: createElement(Probe) });

    expect(mount).toThrow(MissingViewRefError);
    expect(mount).toThrow('useMedia must be used inside a ViewFrame');
  });
});
