import { componentIdSchema } from '@sheavly/protocol/view/view.validator';
import { createUiRuntime } from '../runtime/runtime.helper.js';
import { fakeActionPort } from './action-port.fake.js';
import type { FakeAnswer } from './action-port.types.js';
import { mediaComponent } from './conformance-media.fake.js';
import { fakeTimers } from './fake-timers.fake.js';
import { settleFrames } from './frame-builders.fake.js';
import { fakeSourcePort } from './source-port.fake.js';
import { entryEvent, putEntry, viewRefOf } from './view-entries.fake.js';
import { fakeViewFeed } from './view-feed.fake.js';

/**
 * A runtime that holds one view of the extension `browser` (or `owner`) with a media component
 * `page`, on a hand-driven feed, a fake frames port, a fake action port and timers a test drives:
 * what a test of media sessions starts from. `media` overrides the component's props, `put`
 * publishes the next revision of the view, and `mount()` mounts the component.
 */
export function startMediaRuntime(
  params: {
    owner?: string;
    media?: Record<string, unknown>;
    withActions?: boolean;
    answer?: FakeAnswer;
    /** Whether the UI announces `media` (the default); `false` leaves its capabilities empty. */
    announced?: boolean;
  } = {},
) {
  const { owner = 'browser', media = {}, withActions = true, answer, announced = true } = params;
  const driver = fakeViewFeed();
  const timers = fakeTimers();
  const sources = fakeSourcePort();
  const actions = fakeActionPort(answer ? { answer } : {});
  const runtime = createUiRuntime({
    feed: driver.feed,
    capabilities: { components: announced ? ['media'] : [], surfaces: [] },
    sources: sources.port,
    timers,
    ...(withActions && { actions: actions.port }),
  });
  const view = viewRefOf(owner);
  let rev = 1;

  driver.emit(entryEvent(putEntry({ root: mediaComponent(media), owner })));

  const mountSession = async (id = 'page') => {
    const session = runtime.media().mount({ view, id: componentIdSchema.parse(id) });

    await settleFrames();

    return session;
  };

  return {
    ...driver,
    runtime,
    timers,
    sources,
    actions,
    view,
    /** Mounts the media component `id` (`page`), and lets its stream open. */
    mount: mountSession,
    /** Mounts the component and captures the keyboard for it by a click of the user's. */
    mountCaptured: async () => {
      const session = await mountSession();

      session?.capture({ via: 'click', trusted: true });

      return session;
    },
    /** Every input event of every batch the action port received, in order. */
    sentInput: () =>
      actions.sent.flatMap((call) => (call.by === 'extension' ? (call.body.input ?? []) : [])),
    /** Publishes the next revision of the view with this root. */
    put: (root: unknown) => {
      rev += 1;
      driver.emit(entryEvent(putEntry({ root, owner, rev })));
    },
  };
}
