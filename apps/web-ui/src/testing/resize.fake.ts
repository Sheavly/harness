import { vi } from 'vitest';
import type { ResizeStandIn } from './dom-mount.types.js';

type Callback = (entries: ResizeObserverEntry[], observer: ResizeObserver) => void;

/**
 * Installs a `ResizeObserver` for a jsdom test: jsdom has none and does no layout, so nothing
 * ever resizes unless the test says so through `resize`. It reports only the width, as
 * `contentRect`, which is all the web UI reads.
 */
export function installResizeObserver(): ResizeStandIn {
  const watching = new Map<Element, Set<StandInObserver>>();

  class StandInObserver implements ResizeObserver {
    constructor(private readonly callback: Callback) {}

    observe(target: Element): void {
      const observers = watching.get(target) ?? new Set<StandInObserver>();

      observers.add(this);
      watching.set(target, observers);
    }

    unobserve(target: Element): void {
      watching.get(target)?.delete(this);
    }

    disconnect(): void {
      for (const observers of watching.values()) observers.delete(this);
    }

    notify(entry: ResizeObserverEntry): void {
      this.callback([entry], this);
    }
  }

  vi.stubGlobal('ResizeObserver', StandInObserver);

  return {
    resize: ({ element, width }) => {
      const entry: ResizeObserverEntry = {
        target: element,
        contentRect: new DOMRect(0, 0, width, 0),
        borderBoxSize: [],
        contentBoxSize: [],
        devicePixelContentBoxSize: [],
      };

      for (const observer of watching.get(element) ?? []) observer.notify(entry);
    },
    restore: () => {
      vi.unstubAllGlobals();
    },
  };
}
