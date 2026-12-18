import type { ReactNode } from 'react';
import type { Catalogue, WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { putFixture } from '@sheavly/ui-runtime/testing/conformance-build.fake';
import { ViewFrame } from '../catalogue/view-frame.component.js';
import { mountDomWith } from './dom-mount.fake.js';
import { partialCatalogue } from './partial-catalogue.fake.js';

/**
 * Draws `root` as the one view of the transcript, as the page draws a view: through the runtime,
 * the catalogue and the attribution frame, into the document, where Testing Library's `screen`
 * finds it. The caller takes it down with `unmount()`.
 */
export function drawView(params: {
  root: unknown;
  widthClass?: WidthClass;
  catalogue?: Catalogue<ReactNode>;
}): Mounted {
  const { root, widthClass, catalogue = partialCatalogue() } = params;
  const fixture = putFixture({
    name: 'draw/view',
    covers: [],
    root,
    expect: { text: [] },
    ...(widthClass && { widthClass }),
  });

  return mountDomWith({ catalogue, frame: ViewFrame })(fixture);
}
