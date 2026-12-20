import type { PresenceListener } from '@sheavly/extension/ui/ui.types';
import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeRequestSchema } from '@sheavly/protocol/subscription/subscription.validator';
import type { PresenceRegistry } from '../presence/presence-registry.service.js';

/** Test-only: a UI that draws a prompt, a panel, a media component and frames. */
export function fullUi(): AttachedUiCapabilities {
  return {
    catalogue: { major: 1, minor: 0 },
    components: ['media'],
    surfaces: ['prompt', 'panel'],
    sources: ['frames'],
    input: ['key'],
  };
}

/** Test-only: a UI that draws a notification and a chart, and follows node entries. */
export function notifyingUi(): AttachedUiCapabilities {
  return {
    catalogue: { major: 1, minor: 0 },
    components: ['chart'],
    surfaces: ['notification'],
    sources: ['node-entries'],
    input: ['pointer'],
  };
}

/**
 * Test-only: a request for the views channel from now and any `others` (`[name, from]`), with the
 * capabilities of `ui` when given.
 */
export const viewsRequest = (
  ui?: AttachedUiCapabilities,
  others: [string, string][] = [],
  from = 'now',
) =>
  subscribeRequestSchema.parse({
    subscriptions: [
      { channel: 'views', from },
      ...others.map(([channel, from]) => ({ channel, from })),
    ],
    ...(ui && { ui }),
  });

/** Test-only: a reporter for a listener that is not expected to fail. */
export function noReport(): void {
  // Nothing is expected to be reported.
}

/**
 * Test-only: a listener of `registry` and what it hears from now on, as `{ subscribers, ...sets as
 * sorted lists }`; `reported` is what its reporter was told.
 */
export function heardFrom(registry: PresenceRegistry) {
  const reported: unknown[] = [];
  const heard: {
    subscribers: number;
    surfaces: string[];
    components: string[];
    sources: string[];
  }[] = [];
  const listener: PresenceListener = (presence) => {
    heard.push({
      subscribers: presence.subscribers,
      surfaces: [...presence.surfaces].sort(),
      components: [...presence.components].sort(),
      sources: [...presence.sources].sort(),
    });
  };

  return {
    heard,
    reported,
    stop: registry.onChange({ listener, report: (error) => void reported.push(error) }),
  };
}
