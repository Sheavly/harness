import type { CoreComponentType } from '../view.types.js';
import { viewTextContentFixtures } from './view-text-fixtures.fake.js';
import { viewTextInteractionFixtures } from './view-text-interaction-fixtures.fake.js';

/**
 * The `viewText` cases of every core component, by type. Every core component must have a case:
 * the catalogue test fails when one does not, and each case must itself be a valid component.
 */
export function viewTextFixtures(): Record<
  CoreComponentType,
  { name: string; component: unknown; expected: string }[]
> {
  return { ...viewTextContentFixtures(), ...viewTextInteractionFixtures() };
}
