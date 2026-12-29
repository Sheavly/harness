// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runInteractionConformance } from '@sheavly/ui-runtime/testing/conformance-interaction-run.fake';
import { runLiveConformance } from '@sheavly/ui-runtime/testing/conformance-live-run.fake';
import { runConformance } from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { mountDomWith } from '../../testing/dom-mount.fake.js';
import { sweepFixtures } from '../../testing/fixture-sweep.fake.js';
import { ViewFrame } from '../view-frame.component.js';
import { webCatalogue } from '../web-catalogue.utils.js';

const mount = mountDomWith({ catalogue: webCatalogue, frame: ViewFrame });
const strictMount = mountDomWith({ catalogue: webCatalogue, frame: ViewFrame, strict: true });

// The three suites with no overrides and no probe under them: the 16 real components draw
// everything, in the attribution frame the page uses.
runConformance({ name: 'the web catalogue', mount });
runLiveConformance({ name: 'the web catalogue', mount });
runInteractionConformance({ name: 'the web catalogue', mount });

// StrictMode renders and mounts everything twice: nothing is sent twice, nothing is left over.
runConformance({ name: 'the web catalogue, in StrictMode', mount: strictMount });
runLiveConformance({ name: 'the web catalogue, in StrictMode', mount: strictMount });
runInteractionConformance({ name: 'the web catalogue, in StrictMode', mount: strictMount });

describe('what the real components draw is safe markup', () => {
  it('leaves nothing unsafe in any of the 100 fixtures and the hostile views, in StrictMode too', async () => {
    for (const mounter of [mount, strictMount]) {
      const results = await sweepFixtures({ mount: mounter });
      const problems = results.filter((result) => result.problems.length > 0);

      expect(results).toHaveLength(100);
      expect(problems).toEqual([]);
    }
  }, 240_000);
});
