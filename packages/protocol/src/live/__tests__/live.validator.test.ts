import { describe, expect, it } from 'vitest';
import {
  LIVE_MEDIA_TYPES,
  MAX_LIVE_DIMENSION,
  MAX_LIVE_FRAME_BYTES,
  MAX_LIVE_FRAMES_PER_SECOND,
  MAX_LIVE_STREAMS,
} from '../live.constants.js';
import { liveFrameHeaderSchema, liveRequestSchema } from '../live.validator.js';

const header = {
  stream: 'browser.page',
  seq: 0,
  mediaType: 'image/png',
  width: 640,
  height: 480,
  at: 1,
};
const acceptsRequest = (value: unknown) => liveRequestSchema.safeParse(value).success;
const acceptsHeader = (value: unknown) => liveFrameHeaderSchema.safeParse(value).success;

describe('the limits of the live wire', () => {
  it('are the ones the spec names, so no side drifts from them', () => {
    expect(MAX_LIVE_FRAME_BYTES).toBe(2 * 1024 * 1024);
    expect(MAX_LIVE_FRAMES_PER_SECOND).toBe(30);
    expect(MAX_LIVE_STREAMS).toBe(4);
    expect([...LIVE_MEDIA_TYPES]).toEqual(['image/jpeg', 'image/png', 'image/webp']);
  });
});

describe('the live request', () => {
  it('takes one to four distinct namespaced stream names', () => {
    expect(acceptsRequest({ streams: ['browser.page'] })).toBe(true);
    expect(
      acceptsRequest({
        streams: ['a.one', 'a.two', 'a.three', 'a.four'].slice(0, MAX_LIVE_STREAMS),
      }),
    ).toBe(true);
  });

  it('refuses no stream, a fifth, and one named twice', () => {
    expect(acceptsRequest({ streams: [] })).toBe(false);
    expect(acceptsRequest({ streams: ['a.1', 'a.2', 'a.3', 'a.4', 'a.5'] })).toBe(false);
    expect(acceptsRequest({ streams: ['a.one', 'a.one'] })).toBe(false);
  });

  it('refuses a name that is not <extension>.<name>, a non-string and an extra field', () => {
    for (const streams of [['page'], ['Browser.page'], ['a.b.c'], [''], [1], ['../x.y']]) {
      expect(acceptsRequest({ streams })).toBe(false);
    }

    expect(acceptsRequest({ streams: ['a.b'], extra: 1 })).toBe(false);
    expect(acceptsRequest({})).toBe(false);
    expect(acceptsRequest({ streams: 'a.b' })).toBe(false);
  });
});

describe('the live frame header', () => {
  it('accepts a frame of each allowed media type', () => {
    for (const mediaType of LIVE_MEDIA_TYPES) {
      expect(acceptsHeader({ ...header, mediaType })).toBe(true);
    }
  });

  it('refuses a media type outside the allow-list', () => {
    for (const mediaType of [
      'image/gif',
      'image/svg+xml',
      'image/bmp',
      'text/html',
      '',
      'IMAGE/PNG',
    ]) {
      expect(acceptsHeader({ ...header, mediaType })).toBe(false);
    }
  });

  it('bounds the dimensions: whole pixels from 1 to the maximum', () => {
    expect(acceptsHeader({ ...header, width: MAX_LIVE_DIMENSION, height: 1 })).toBe(true);

    for (const bad of [0, -1, 1.5, MAX_LIVE_DIMENSION + 1, Number.NaN, '5']) {
      expect(acceptsHeader({ ...header, width: bad })).toBe(false);
      expect(acceptsHeader({ ...header, height: bad })).toBe(false);
    }
  });

  it('wants a whole non-negative seq and time, a namespaced stream and no extra field', () => {
    for (const bad of [-1, 1.5, '0']) {
      expect(acceptsHeader({ ...header, seq: bad })).toBe(false);
      expect(acceptsHeader({ ...header, at: bad })).toBe(false);
    }

    expect(acceptsHeader({ ...header, stream: 'page' })).toBe(false);
    expect(acceptsHeader({ ...header, extra: true })).toBe(false);
  });
});
