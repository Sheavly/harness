import type { ReactNode } from 'react';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { Divider } from '../catalogue/divider.component.js';
import { Section } from '../catalogue/section.component.js';
import { Stack } from '../catalogue/stack.component.js';
import { probeCatalogue } from './probe-catalogue.fake.js';
import { rendered } from './probe-render.fake.js';

/**
 * The catalogue as far as it is built: the real components that exist, drawn as the page draws
 * them, over the probe's fakes for the components that do not yet. It is there so every fixture of
 * the three conformance suites still runs, with the real components drawing what they own, while
 * the catalogue is built a few components at a time. `defineReactCatalogue` needs all sixteen, so
 * the page's own catalogue object is made when the last one exists, and this fake goes with it.
 */
export function partialCatalogue(): Catalogue<ReactNode> {
  return defineCatalogue<ReactNode>({
    ...probeCatalogue(),
    stack: rendered(Stack),
    section: rendered(Section),
    divider: rendered(Divider),
  });
}
