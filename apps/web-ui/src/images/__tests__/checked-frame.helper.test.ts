// @vitest-environment jsdom
import { StrictMode, createElement, type ReactNode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaFrame } from '@sheavly/ui-runtime/frames/frames.types';
import { frameOf, pngOfSize } from '../../testing/frame-bytes.fake.js';
import { htmlBytes } from '../../testing/image-bytes.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';
import { useCheckedFrame } from '../checked-frame.helper.js';
import { FRAME_DRAW_INTERVAL_MS } from '../images.constants.js';

const urls = useObjectUrls();
const png = (seq: number) => frameOf({ bytes: pngOfSize({ width: 4, height: 4 }), seq });

function draw(params: { strict?: boolean } = {}) {
  const wrapper = params.strict
    ? ({ children }: { children: ReactNode }) => createElement(StrictMode, null, children)
    : undefined;

  return renderHook((props: { frame: MediaFrame | undefined }) => useCheckedFrame(props.frame), {
    initialProps: { frame: undefined as MediaFrame | undefined },
    ...(wrapper && { wrapper }),
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('a live frame is drawn from a blob address that lives as long as the frame does', () => {
  it('is none until a frame comes, and then one blob address typed by the page', () => {
    const view = draw();

    expect(view.result.current).toEqual({ status: 'none' });

    view.rerender({ frame: png(1) });

    expect(view.result.current).toEqual({ status: 'ready', url: 'blob:test/1' });
    expect(urls.created[0]?.blob.type).toBe('image/png');
  });

  it('revokes the address when the next frame replaces it, and again when the component goes', () => {
    const view = draw();

    view.rerender({ frame: png(1) });
    act(() => {
      vi.advanceTimersByTime(FRAME_DRAW_INTERVAL_MS);
    });
    view.rerender({ frame: png(2) });

    expect(urls.created).toHaveLength(2);
    expect(urls.revoked).toEqual(['blob:test/1']);
    expect(urls.live()).toEqual(['blob:test/2']);

    view.unmount();

    expect(urls.live()).toEqual([]);
  });

  it('revokes the address and shows none when the stream goes', () => {
    const view = draw();

    view.rerender({ frame: png(1) });
    view.rerender({ frame: undefined });

    expect(view.result.current).toEqual({ status: 'none' });
    expect(urls.live()).toEqual([]);
  });

  it('leaves nothing alive when StrictMode mounts, unmounts and mounts it again', () => {
    const view = draw({ strict: true });

    view.rerender({ frame: png(1) });

    expect(urls.live()).toHaveLength(1);
    view.unmount();
    expect(urls.live()).toEqual([]);
  });

  it('makes no address for a frame it refuses, and says why', () => {
    const view = draw();

    view.rerender({ frame: frameOf({ bytes: htmlBytes() }) });

    expect(view.result.current).toEqual({ status: 'refused', reason: 'type_mismatch' });
    expect(urls.created).toEqual([]);
  });
});

describe('the frame rate is bounded: a frame that comes too soon waits, and a newer one replaces it', () => {
  it('draws at most one picture in each interval, and the newest of those that came', () => {
    const view = draw();

    view.rerender({ frame: png(1) });

    // Thirty frames, one every millisecond, inside one interval: one more picture is made, of the last.
    for (let seq = 2; seq <= 30; seq += 1) {
      act(() => {
        vi.advanceTimersByTime(1);
      });

      view.rerender({ frame: png(seq) });
    }

    expect(urls.created).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(FRAME_DRAW_INTERVAL_MS);
    });

    expect(urls.created).toHaveLength(2);
    expect(urls.live()).toEqual(['blob:test/2']);
  });
});
