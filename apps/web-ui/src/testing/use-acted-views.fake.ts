import type { ReactNode } from 'react';
import { afterEach } from 'vitest';
import type { Catalogue, WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { interactionFixture } from '@sheavly/ui-runtime/testing/interaction-build.fake';
import { ViewFrame } from '../catalogue/view-frame.component.js';
import { mountDomWith } from './dom-mount.fake.js';
import { partialCatalogue } from './partial-catalogue.fake.js';
import type { ActedView } from './testing.types.js';

/**
 * Draws views a test can act on, as `useDrawnViews` draws views it only reads: the view is the one
 * of an interaction fixture, so the page has a scripted action port and `interact` performs a
 * gesture on the controls with real events. The latest one is taken down after each test. Call it
 * once, at the top of the test file, with the catalogue to draw in (the one built so far when
 * none is given).
 */
export function useActedViews(
  catalogue: Catalogue<ReactNode> = partialCatalogue(),
): (root: unknown, widthClass?: WidthClass) => ActedView {
  let drawn: ActedView | undefined;

  afterEach(() => {
    drawn?.unmount();
    drawn = undefined;
  });

  return (root, widthClass) => {
    const fixture = interactionFixture({ name: 'act/view', covers: [], root, steps: [] });
    const mounted = mountDomWith({ catalogue, frame: ViewFrame })({
      ...fixture,
      ...(widthClass && { widthClass }),
    });
    const { interact, sent } = mounted;

    if (interact === undefined || sent === undefined) {
      throw new Error('the mount cannot be acted on');
    }

    drawn = { ...mounted, interact, sent };

    return drawn;
  };
}
