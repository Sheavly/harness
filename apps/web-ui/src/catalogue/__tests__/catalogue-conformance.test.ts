// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { runInteractionConformance } from '@sheavly/ui-runtime/testing/conformance-interaction-run.fake';
import { runLiveConformance } from '@sheavly/ui-runtime/testing/conformance-live-run.fake';
import { runConformance } from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { mountDomWith } from '../../testing/dom-mount.fake.js';
import { sweepFixtures } from '../../testing/fixture-sweep.fake.js';
import { partialCatalogue } from '../../testing/partial-catalogue.fake.js';
import { ViewFrame } from '../view-frame.component.js';

const mount = mountDomWith({ catalogue: partialCatalogue(), frame: ViewFrame });
const strictMount = mountDomWith({ catalogue: partialCatalogue(), frame: ViewFrame, strict: true });

// The three suites with no overrides: the components built so far draw what they own, in the
// attribution frame the page uses, and the probe's fakes draw the rest.
runConformance({ name: 'the web catalogue so far', mount });
runLiveConformance({ name: 'the web catalogue so far', mount });
runInteractionConformance({ name: 'the web catalogue so far', mount });

// StrictMode renders and mounts everything twice: nothing is sent twice, nothing is left over.
runConformance({ name: 'the web catalogue so far, in StrictMode', mount: strictMount });
runLiveConformance({ name: 'the web catalogue so far, in StrictMode', mount: strictMount });
runInteractionConformance({
  name: 'the web catalogue so far, in StrictMode',
  mount: strictMount,
});

describe('what the real components draw is safe markup', () => {
  it('leaves nothing unsafe in any of the 89 fixtures and the hostile views, in StrictMode too', async () => {
    for (const mounter of [mount, strictMount]) {
      const results = await sweepFixtures({ mount: mounter });
      const problems = results.filter((result) => result.problems.length > 0);

      expect(results).toHaveLength(89);
      expect(problems).toEqual([]);
    }
  }, 240_000);
});
