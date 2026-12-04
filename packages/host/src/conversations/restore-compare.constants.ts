import type { RestoreObservation } from './restore-compare.types.js';

/** The fields of a restore a comparison looks at, in the order it reports them. */
export const OBSERVED_FIELDS: (keyof RestoreObservation)[] = [
  'sessions',
  'released',
  'isReleased',
  'lastTokens',
  'messages',
  'owed',
];
