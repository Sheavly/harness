import type { Fixture } from '../conformance/conformance.types.js';
import { attributionFixtures } from './conformance-attribution.fake.js';
import { coreFixtures } from './conformance-core.fake.js';
import { fallbackFixtures } from './conformance-fallback.fake.js';
import { injectionFixtures } from './conformance-injection.fake.js';
import { mediaFixtures } from './conformance-media.fake.js';
import { patchFixtures } from './conformance-patches.fake.js';
import { surfaceFixtures } from './conformance-surfaces.fake.js';
import { widthFixtures } from './conformance-width.fake.js';

/**
 * The conformance fixtures: what every UI must show, as data. Every core component; every
 * surface and what a UI without it draws; patches (replace, append, remove), stale and skipped
 * revisions, placement order and snapshots; the fallback of components a UI does not draw; media
 * in a UI that does not announce it; injection strings; the owner of every view being shown (spec §8.3); and the width classes. A new call returns a new array, so a test cannot
 * change what another reads. They are written to `conformance-fixtures.json` for a UI that is not
 * TypeScript (`npm run fixtures -w @sheavly/ui-runtime`), and a test holds the two equal.
 */
export function conformanceFixtures(): Fixture[] {
  return [
    ...coreFixtures(),
    ...surfaceFixtures(),
    ...patchFixtures(),
    ...fallbackFixtures(),
    ...mediaFixtures(),
    ...injectionFixtures(),
    ...attributionFixtures(),
    ...widthFixtures(),
  ];
}
