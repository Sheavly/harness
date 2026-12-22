import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import type {
  Presence,
  PresenceComponent,
  PresenceSource,
  PresenceSurface,
} from '@sheavly/extension/ui/ui.types';

/**
 * What the UIs attached say they draw, together: each one counts as a subscriber, and the sets are
 * the union of what each lists. A UI that sent nothing (`undefined`) counts and adds nothing,
 * since it draws the transcript only.
 */
export function aggregatePresence(uis: Iterable<AttachedUiCapabilities | undefined>): Presence {
  const surfaces = new Set<PresenceSurface>();
  const components = new Set<PresenceComponent>();
  const sources = new Set<PresenceSource>();
  let subscribers = 0;

  for (const ui of uis) {
    subscribers += 1;

    for (const surface of ui?.surfaces ?? []) surfaces.add(surface);

    for (const component of ui?.components ?? []) components.add(component);

    for (const source of ui?.sources ?? []) sources.add(source);
  }

  return { subscribers, surfaces, components, sources };
}
