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

const NEVER_SHOWN = ['page-input', 'browser.page'];

/** A media component that does not pass its schema: its alt alone is shown, announced or not. */
function notValidFixture(params: { name: string; announced: boolean }): Fixture {
  return treeFixture({
    name: params.name,
    covers: ['media', 'fallback/alt'],
    ...(params.announced && { components: ['media' as const] }),
    root: stack(mediaComponent({ aspect: { w: 0, h: 0 } })),
    expect: { text: [ALT], absent: [NOTE, 'page-input'] },
  });
}

/**
 * The fixtures of a media component in a UI that announces it (`components: ['media']`; the UI
 * announces it only if its catalogue has a renderer, so a UI without one is in the unannounced
 * case, which these hold too): the component reaches a UI that announced it as itself, wherever a
 * stack, a section or a list may hold one and also with no id, and a UI may draw it live. Every UI
 * shows its alt, and none shows what the component forwards (its action) or the stream it is bound
 * to; one that is not valid is shown by its alt alone, announced or not.
 */
function announcedMediaFixtures(): Fixture[] {
  const { id: _id, ...withoutId } = mediaComponent();

  return [
    treeFixture({
      name: 'media/announced-shows-its-alt-and-nothing-it-binds',
      covers: ['media'],
      components: ['media'],
      root: stack(mediaComponent({ poster: POSTER })),
      expect: { text: [ALT], absent: NEVER_SHOWN },
    }),
    treeFixture({
      name: 'media/announced-in-a-section-and-a-list',
      covers: ['media', 'section', 'list'],
      components: ['media'],
      root: stack(
        { type: 'section', title: 'Outer', children: [mediaComponent({ id: 'one' })] },
        { type: 'list', items: [mediaComponent({ id: 'two' })] },
      ),
      expect: { text: ['Outer', ALT], order: ['Outer', ALT], absent: NEVER_SHOWN },
    }),
    treeFixture({
      name: 'media/announced-without-an-id',
      covers: ['media'],
      components: ['media'],
      root: stack(withoutId),
      expect: { text: [ALT], absent: NEVER_SHOWN },
    }),
    notValidFixture({ name: 'media/announced-not-valid-is-shown-by-its-alt', announced: true }),
    putFixture({
      name: 'media/announced-in-a-held-view',
      covers: ['media'],
      components: ['media'],
      root: stack(mediaComponent({ poster: POSTER })),
      expect: { text: [ALT], absent: NEVER_SHOWN },
    }),
  ];
}

/**
 * The fixtures of a media component: in a UI that does not announce it (a UI announces nothing a
 * fixture does not grant) it is replaced by its degradation, a section titled by the alt with the
 * poster and the note that the live view is not here, before it reaches the UI's code. What the
 * component forwards (its action, its stream) is never shown, and a media component that is not
 * valid is shown by its alt alone. The announced ones follow.
 */
export function mediaFixtures(): Fixture[] {
  return [
    ...announcedMediaFixtures(),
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
    notValidFixture({ name: 'media/not-valid-is-shown-by-its-alt', announced: false }),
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
