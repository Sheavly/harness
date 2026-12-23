import type { CatalogueComponentType } from '../view.types.js';
import { viewTextContentFixtures } from './view-text-fixtures.fake.js';
import { viewTextInteractionFixtures } from './view-text-interaction-fixtures.fake.js';
import { viewTextMediaFixtures } from './view-text-media-fixtures.fake.js';

/**
 * The `viewText` cases of every component the catalogue lists, by type. Every entry must have a
 * case: the catalogue test fails when one does not, and each case must itself be a valid
 * component. An extended component's text is that of its degradation.
 */
export function viewTextFixtures(): Record<
  CatalogueComponentType,
  { name: string; component: unknown; expected: string }[]
> {
  return {
    ...viewTextContentFixtures(),
    ...viewTextInteractionFixtures(),
    ...viewTextMediaFixtures(),
  };
}
