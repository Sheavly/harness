import { describe, expect, it } from 'vitest';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import {
  fixtureRuntime,
  renderFixture,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import {
  conformanceResults,
  runConformance,
} from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { textCatalogue } from '@sheavly/ui-runtime/text/text-catalogue.utils';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { plainTerminalText } from '../../render/terminal-text.utils.js';
import { textOfViews } from '../text-views.helper.js';

/**
 * The `classic` and `plain` modes: the runtime's text UI through `textOfViews`. A `tree` fixture
 * has no views to place, so its resolved tree is drawn with the same text catalogue. The runtime
 * is the kit's: the surfaces and width class each fixture says the UI has, and every surface
 * drawn, which is what the text UI is.
 */
function mountPlain(fixture: Fixture): Mounted {
  const catalogue = textCatalogue();
  const runtime = fixtureRuntime({ fixture, catalogue });
  const text =
    fixture.input.kind === 'tree'
      ? plainTerminalText(renderFixture({ fixture, catalogue, runtime }).join('\n'))
      : textOfViews(runtime);

  return { visibleText: () => text, unmount: () => runtime.close() };
}

runConformance({ name: 'terminal-plain', mount: mountPlain });

describe('the plain modes', () => {
  it('pass every fixture of the kit', () => {
    expect(
      conformanceResults({ mount: mountPlain }).filter(({ problems }) => problems.length > 0),
    ).toEqual([]);
  });

  it('write no escape, bell or styling in any fixture', () => {
    const fixtures = conformanceFixtures();

    expect(fixtures.length).toBeGreaterThan(50);

    for (const fixture of fixtures) {
      const text = mountPlain(fixture).visibleText();

      expect(strayControls(text), fixture.name).toEqual([]);
    }
  });
});
