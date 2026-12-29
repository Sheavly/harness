import { describe, expect, it } from 'vitest';
import { startMediaRuntime } from '../../testing/media-runtime.fake.js';

describe('a runtime whose UI announced media', () => {
  it('holds the media component itself in its view, and the session mounts on it', async () => {
    const world = startMediaRuntime();
    const [view] = world.runtime.views('transcript');

    expect(view?.root).toMatchObject({ type: 'media', id: 'page', alt: 'Live view of Example' });
    expect(await world.mount()).toBeDefined();
  });

  it('resolves a node it is asked about the same way', () => {
    const world = startMediaRuntime();

    expect(
      world.runtime.resolve({
        type: 'stack',
        children: [
          {
            type: 'media',
            alt: 'a',
            source: { kind: 'frames', stream: 'browser.page' },
            aspect: { w: 4, h: 3 },
          },
        ],
      }),
    ).toMatchObject({ children: [{ type: 'media' }] });
  });
});

describe('a runtime whose UI did not announce media', () => {
  it('holds its degradation, a section with no media in it, and opens no session', async () => {
    const world = startMediaRuntime({ announced: false });
    const [view] = world.runtime.views('transcript');

    expect(view?.root).toMatchObject({
      type: 'section',
      id: 'page',
      title: 'Live view of Example',
    });
    expect(JSON.stringify(view?.root)).not.toContain('"media"');
    expect(await world.mount()).toBeUndefined();
  });
});
