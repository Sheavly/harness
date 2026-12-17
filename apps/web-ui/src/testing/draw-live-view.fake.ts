import type {
  Fixture,
  LiveFixtureSource,
  Mounted,
} from '@sheavly/ui-runtime/conformance/conformance.types';
import { entryEvent, putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { ViewFrame } from '../catalogue/view-frame.component.js';
import { mountDomWith } from './dom-mount.fake.js';
import { partialCatalogue } from './partial-catalogue.fake.js';

/**
 * Draws `root` as the one view of the build extension, with what the scripted nodes give: a bound
 * log in it follows its node, as it does in the page. It returns as soon as it is drawn; a test
 * waits for the nodes with `settled()`, and takes it down with `unmount()`.
 */
export function drawLiveView(params: { root: unknown; sources: LiveFixtureSource[] }): Mounted {
  const { root, sources } = params;
  const fixture: Fixture = {
    name: 'draw/live-view',
    covers: [],
    input: { kind: 'live', events: [entryEvent(putEntry({ owner: 'build', root }))], sources },
    expect: { text: [] },
  };

  return mountDomWith({ catalogue: partialCatalogue(), frame: ViewFrame })(fixture);
}
