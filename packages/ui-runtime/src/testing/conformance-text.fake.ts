import type { WidthClass } from '../catalogue/catalogue.types.js';
import type { Fixture, Mounted } from '../conformance/conformance.types.js';
import { textCatalogue } from '../text/text-catalogue.utils.js';
import { renderTextUi } from '../text/text-ui.utils.js';
import { fixtureRuntime, renderFixture } from './conformance-adapter.fake.js';
import { followBoundLogs } from './conformance-live-port.fake.js';
import { interactionsOf, scriptedPort } from './conformance-interact.fake.js';

/**
 * The mount of the text UI, the reference adapter the conformance suite runs first: a fixture
 * drawn with the text catalogue, every surface as text. `widthClass` and `afterwards` exist for
 * the meta-test, which breaks the adapter on purpose: the first draws in another width class than
 * the fixture says, the second changes the text it ends with.
 */
export function textMountWith(
  options: { widthClass?: WidthClass; afterwards?: (text: string) => string } = {},
): (fixture: Fixture) => Mounted {
  const { afterwards = (text: string) => text } = options;

  return (fixture) => {
    const catalogue = textCatalogue();
    const scripted = fixture.input.kind === 'interaction' ? scriptedPort() : undefined;
    const runtime = fixtureRuntime({
      fixture,
      catalogue,
      ...(options.widthClass && { widthClass: options.widthClass }),
      ...(scripted && { actions: scripted.fake.port }),
    });
    const interactions = scripted && interactionsOf({ runtime, scripted });
    const following = fixture.input.kind === 'live' ? followBoundLogs(runtime) : undefined;
    // Drawn when asked, not at mount: a live fixture's lines arrive after it.
    const text = () =>
      fixture.input.kind === 'tree'
        ? renderFixture({ fixture, catalogue, runtime }).join('\n')
        : renderTextUi(runtime);

    return {
      visibleText: () => afterwards(text()),
      ...(following && { settled: () => following.settled() }),
      ...interactions,
      unmount: () => {
        following?.stop();
        runtime.close();
      },
    };
  };
}

/** The text UI's mount, as the suite runs it. */
export function mountText(fixture: Fixture): Mounted {
  return textMountWith()(fixture);
}
