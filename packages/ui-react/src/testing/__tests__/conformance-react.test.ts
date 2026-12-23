import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { attributionOf } from '@sheavly/ui-runtime/attribution/attribution.utils';
import { textCatalogue } from '@sheavly/ui-runtime/text/text-catalogue.utils';
import { viewTextOf } from '@sheavly/ui-runtime/text/text-ui.utils';
import { TEXT_SURFACE_ORDER } from '@sheavly/ui-runtime/text/text.constants';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import {
  fixtureRuntime,
  renderFixture,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';
import {
  followedResults,
  liveConformanceResults,
  runLiveConformance,
} from '@sheavly/ui-runtime/testing/conformance-live-run.fake';
import {
  conformanceResults,
  runConformance,
} from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { defineReactCatalogue } from '../../react-catalogue/react-catalogue.utils.js';
import { mountReact, mountReactWith } from '../conformance-react.fake.js';
import { minimalReactCatalogue } from '../minimal-react-catalogue.fake.js';

// The whole kit, with no overrides: the same fixtures the text UI passes.
runConformance({ name: 'ui-react minimal catalogue', mount: mountReact });

// The live fixtures too: the minimal catalogue follows a bound log through `useLive`.
runLiveConformance({ name: 'ui-react minimal catalogue', mount: mountReact });

// Whitespace is collapsed below, so one test keeps the label-first order uncollapsed. The minimal
// catalogue draws table, kv and form cells through `viewText`, so their children and
// `context.render` are not exercised here.
const collapsed = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * What the text UI says for a fixture, each view INCLUDING the attribution frame it is drawn in
 * (its `attributionOf` label, then its text from the text renderer), or the tree's text: so a
 * binding that leaves a view unframed, or frames it wrongly, differs from this.
 */
function framedTextUi(fixture: Fixture): string {
  const catalogue = textCatalogue();
  const runtime = fixtureRuntime({ fixture, catalogue });

  try {
    if (fixture.input.kind === 'tree') {
      return renderFixture({ fixture, catalogue, runtime }).join('\n');
    }

    return TEXT_SURFACE_ORDER.flatMap((surface) =>
      runtime
        .views(surface)
        .map((view) => `${attributionOf(view).label}\n${viewTextOf({ view, runtime })}`),
    ).join('\n');
  } finally {
    runtime.close();
  }
}

const failing = (mount: (fixture: Fixture) => Mounted) =>
  conformanceResults({ mount })
    .filter(({ problems }) => problems.length > 0)
    .map(({ name }) => name);

describe('the React binding against the text renderer', () => {
  it.each(conformanceFixtures().map((fixture) => [fixture.name, fixture] as const))(
    'shows the same visible text, frames included, as the text renderer for %s',
    (_name, fixture) => {
      const mounted = mountReact(fixture);

      try {
        expect(collapsed(mounted.visibleText())).toBe(collapsed(framedTextUi(fixture)));
      } finally {
        mounted.unmount();
      }
    },
  );

  it('draws the frame label before the view text, with the whitespace as drawn', () => {
    const fixture = conformanceFixtures().find(
      ({ name }) => name === 'attribution/panel-names-its-owner',
    );
    const mounted = fixture && mountReact(fixture);
    const text = mounted?.visibleText() ?? '';

    mounted?.unmount();
    expect(text).toMatch(/^⬡ ci-runner — Pipeline\s*\n\s*panel body/);
  });

  it('is the suite that can fail: a catalogue that draws nothing fails every fixture', () => {
    const nothing = () => null;
    const silent = mountReactWith({
      catalogue: defineReactCatalogue({
        stack: nothing,
        section: nothing,
        divider: nothing,
        text: nothing,
        code: nothing,
        list: nothing,
        table: nothing,
        kv: nothing,
        progress: nothing,
        link: nothing,
        image: nothing,
        log: nothing,
        button: nothing,
        form: nothing,
        choice: nothing,
        confirm: nothing,
      }),
    });

    expect(failing(silent)).toHaveLength(conformanceFixtures().length);
  });

  it('fails the attribution fixtures when the frame draws no owner, and the framed comparison', () => {
    const unframed = mountReactWith({
      catalogue: minimalReactCatalogue(),
      frame: ({ children }) => children,
    });
    const names = failing(unframed);

    expect(names).toEqual(
      expect.arrayContaining([
        'attribution/transcript-names-each-owner',
        'attribution/panel-names-its-owner',
        'attribution/degraded-panel-names-its-owner',
        'attribution/awkward-title-follows-the-owner',
        'attribution/extension-named-harness-is-not-the-harness',
      ]),
    );

    const fixture = conformanceFixtures().find(({ name }) => name === 'core/text');
    const mounted = fixture && unframed(fixture);

    expect(fixture && mounted && collapsed(mounted.visibleText())).not.toBe(
      fixture && collapsed(framedTextUi(fixture)),
    );
    mounted?.unmount();
  });

  it('fails a catalogue whose containers ignore their children, which the framed text shows', () => {
    const ignoresChildren = defineReactCatalogue({
      stack: () => 'x',
      section: () => 'x',
      divider: () => null,
      text: () => null,
      code: () => null,
      list: () => 'x',
      table: () => null,
      kv: () => null,
      progress: () => null,
      link: () => null,
      image: () => null,
      log: () => null,
      button: () => null,
      form: () => null,
      choice: () => null,
      confirm: () => 'x',
    });

    expect(failing(mountReactWith({ catalogue: ignoresChildren }))).toEqual(
      expect.arrayContaining(['core/stack', 'core/section', 'core/list', 'core/confirm']),
    );
  });

  it('fails every live fixture for a catalogue that draws a bound log without following it', async () => {
    const staticLog = defineCatalogue<ReactNode>({
      ...minimalReactCatalogue(),
      log: (params) => viewText(params.component),
    });
    const results = followedResults(
      await liveConformanceResults({ mount: mountReactWith({ catalogue: staticLog }) }),
    );

    expect(results.length).toBeGreaterThan(0);
    expect(results.every(({ problems }) => problems.length > 0)).toBe(true);
  });

  it('fails the fixtures that name what a UI that ignores the width class would show', () => {
    const ignoresWidth = (fixture: Fixture): Mounted =>
      mountReact({ ...fixture, widthClass: 'wide' });

    expect(failing(ignoresWidth)).toEqual(['width/narrow-hides-priority-3-columns']);
  });
});
