import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { PageGuards } from '../playwright-page-guards.service.js';

/** A page that is only what the guards ask of it: events they listen to, and the few calls they make. */
function fakePage() {
  const events = new EventEmitter();

  return {
    events,
    page: Object.assign(events, {
      routeWebSocket: () => Promise.resolve(),
      mainFrame: () => ({}),
    }),
  };
}

describe('what a page is held to whatever it does', () => {
  it('has the library take the chooser of files, and leaves it unanswered', () => {
    const { events, page } = fakePage();
    const host = {
      settle: () => undefined,
      endStreamsOf: () => undefined,
      report: () => undefined,
      relaySocket: () => undefined,
    };
    const floor = { note: () => undefined };

    new PageGuards(host as never).watch({ page: page as never, floor: floor as never });

    // The library only takes the dialog when something listens for it.
    expect(events.listenerCount('filechooser')).toBe(1);

    let setFiles = 0;

    events.emit('filechooser', {
      setFiles: () => {
        setFiles += 1;
      },
    });

    expect(setFiles).toBe(0);
  });
});
