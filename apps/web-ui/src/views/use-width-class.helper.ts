import { useEffect, useState } from 'react';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { widthClassOf } from './width-class.utils.js';

/**
 * The width class of an element, kept as the browser resizes it. Give `watch` as the element's
 * `ref`; `widthClass` is `undefined` until the browser has measured it once, so nothing is built
 * for a width that is a guess. A `ResizeObserver` reports a size when it starts observing, and again
 * on every change; the class changes only when a size crosses a threshold.
 */
export function useWidthClass(): {
  watch: (element: HTMLElement | null) => void;
  widthClass: WidthClass | undefined;
} {
  const [element, watch] = useState<HTMLElement | null>(null);
  const [widthClass, setWidthClass] = useState<WidthClass | undefined>(undefined);

  useEffect(() => {
    if (element === null) return undefined;

    const observer = new ResizeObserver((entries) => {
      const latest = entries.at(-1);

      if (latest) setWidthClass(widthClassOf(latest.contentRect.width));
    });

    observer.observe(element);

    return () => {
      observer.disconnect();
    };
  }, [element]);

  return { watch, widthClass };
}
