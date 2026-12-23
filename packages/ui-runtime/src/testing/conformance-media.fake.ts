import type { Fixture } from '../conformance/conformance.types.js';
import { putFixture, treeFixture } from './conformance-build.fake.js';
import {
  action,
  button,
  click,
  interactionFixture,
  reaches,
  stack,
} from './interaction-build.fake.js';

const POSTER = '11111111-1111-4111-8111-111111111111';
const ALT = 'Live view of Example';
const NOTE = 'live view not available here';

/** A complete media component bound to `browser.page`, forwarding input to `page-input`. */
export function mediaComponent(extra: Record<string, unknown> = {}) {
  return {
    type: 'media',
    id: 'page',
    alt: ALT,
    source: { kind: 'frames', stream: 'browser.page' },
    aspect: { w: 1280, h: 800 },
    input: { action: { name: 'page-input' }, events: ['pointer', 'wheel', 'key', 'text'] },
    ...extra,
  };
}

/**
 * The fixtures of a media component in a UI that does not announce it (every UI today): it is
 * replaced by its degradation, a section titled by the alt with the poster and the note that the
 * live view is not here, before it reaches the UI's code. What the component forwards (its action,
 * its stream) is never shown, and a media component that is not valid is shown by its alt alone.
 */
export function mediaFixtures(): Fixture[] {
  return [
    treeFixture({
      name: 'media/unannounced-degrades-to-its-alt-section',
      covers: ['media', 'section', 'image', 'text', 'fallback/extended'],
      root: stack(mediaComponent({ poster: POSTER })),
      expect: {
        text: [ALT, NOTE],
        order: [ALT, NOTE],
        absent: ['page-input', 'browser.page'],
      },
    }),
    treeFixture({
      name: 'media/without-a-poster',
      covers: ['media', 'section', 'text', 'fallback/extended'],
      root: stack(mediaComponent()),
      expect: { text: [ALT, NOTE], absent: ['image'] },
    }),
    treeFixture({
      name: 'media/not-valid-is-shown-by-its-alt',
      covers: ['media', 'fallback/alt'],
      root: stack(mediaComponent({ aspect: { w: 0, h: 0 } })),
      expect: { text: [ALT], absent: [NOTE, 'page-input'] },
    }),
    putFixture({
      name: 'media/in-a-held-view',
      covers: ['media', 'section', 'fallback/extended'],
      root: stack(mediaComponent({ poster: POSTER })),
      expect: { text: [ALT, NOTE], absent: ['page-input'] },
    }),
  ];
}

/**
 * A view with a media component and a button: a UI that does not draw media keeps the view's other
 * controls working, and the button sends what it always does.
 */
export function mediaInteractionFixtures(): Fixture[] {
  return [
    interactionFixture({
      name: 'media/other-controls-keep-working',
      covers: ['media', 'button', 'interaction/click'],
      root: stack(mediaComponent({ poster: POSTER }), button('back', action('navigate'))),
      steps: [
        {
          do: click('back'),
          expect: { sent: reaches({ action: 'navigate', component: 'back' }) },
        },
      ],
      text: [ALT, NOTE, 'back'],
    }),
  ];
}
