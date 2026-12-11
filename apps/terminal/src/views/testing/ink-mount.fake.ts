import { stripVTControlCharacters } from 'node:util';
import { Box, renderToString, Text } from 'ink';
import { createElement, Fragment, type ReactNode } from 'react';
import type { ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import { Surface } from '@sheavly/ui-react/surface/surface.helper';
import type { Catalogue, WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { Fixture, Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { TEXT_SURFACE_ORDER } from '@sheavly/ui-runtime/text/text.constants';
import {
  fixtureRuntime,
  renderFixture,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';
import { followBoundLogs } from '@sheavly/ui-runtime/testing/conformance-live-port.fake';
import { defaultPalette } from '../../theme/palette.utils.js';
import type { Palette } from '../../theme/theme.types.js';
import type { LiveLines } from '../live-lines.types.js';
import { terminalViews } from '../terminal-views.helper.js';
import { terminalFrame } from '../view-frame.component.js';
import { LOG_TAIL_ROWS } from '../views.constants.js';

/** The columns a width class is laid out in, so the runtime's class and Ink's layout agree. */
export function columnsOfWidthClass(widthClass: WidthClass | undefined): number {
  if (widthClass === 'narrow') return 50;

  return widthClass === 'wide' ? 120 : 80;
}

type InkMountParams = {
  catalogue: Catalogue<ReactNode>;
  /** The frame under test; the terminal's own by default. */
  frame?: ViewFrameRender;
  /** The columns a fixture is laid out in; its width class's (`columnsOfWidthClass`) by default. */
  columns?: (fixture: Fixture) => number;
  palette?: Palette;
  noColor?: boolean;
  /**
   * For a catalogue that draws bare strings (`minimalReactCatalogue`): Ink draws a string only
   * inside a `<Text>`, so the body is wrapped in one. A catalogue of Ink components leaves it off.
   */
  bareStrings?: boolean;
};

/**
 * What a terminal draws for a fixture: every surface in the order the text UI writes them, each
 * through `Surface`, so a `feed` fixture goes through the whole binding (as the React binding's
 * own mount does with its private `screenOf`). A `tree` fixture is one wire tree through
 * `resolve` alone, drawn with the catalogue directly.
 */
function screenNodes(params: {
  fixture: Fixture;
  runtime: ReturnType<typeof fixtureRuntime>;
  catalogue: Catalogue<ReactNode>;
}): ReactNode[] {
  const { fixture, runtime, catalogue } = params;

  return fixture.input.kind === 'tree'
    ? renderFixture({ fixture, catalogue, runtime }).map((node, at) =>
        createElement(Fragment, { key: at }, node),
      )
    : TEXT_SURFACE_ORDER.map((name) => createElement(Surface, { key: name, name }));
}

/** The frame with its body in a `<Text>`, for a catalogue of bare strings. */
function frameWithBareStrings(frame: ViewFrameRender): ViewFrameRender {
  return ({ attribution, children }) =>
    frame({ attribution, children: createElement(Text, null, children) });
}

/**
 * The mount of the terminal for `runConformance`: a fixture's runtime and `catalogue` under the
 * binding's provider and the terminal's frame, in a `ViewEnvironment`, laid out by Ink's own
 * `renderToString` at the fixture's columns (synchronous, no stdout, no new dependency).
 * `visibleText()` is the frame with its ANSI stripped, as the kit compares visible text. Stripping
 * would hide a leaked escape, so a test of injection must read the raw frame too.
 */
export function mountInkWith(params: InkMountParams): (fixture: Fixture) => Mounted {
  const raw = mountInkRawWith(params);

  return (fixture) => {
    const mounted = raw(fixture);

    return {
      visibleText: () => stripVTControlCharacters(mounted.visibleText()),
      ...(mounted.settled && { settled: () => mounted.settled?.() ?? Promise.resolve() }),
      unmount: () => {
        mounted.unmount();
      },
    };
  };
}

/**
 * The same mount with the frame as Ink writes it, ANSI included (`visibleText()` is not
 * stripped): what a test of injection reads, as stripping would hide an escape that leaked.
 */
export function mountInkRawWith(params: InkMountParams): (fixture: Fixture) => Mounted {
  return (fixture) => {
    const runtime = fixtureRuntime({ fixture, catalogue: params.catalogue });
    // A live fixture's lines arrive after it is mounted: drawn when asked, once they have.
    const following = fixture.input.kind === 'live' ? followBoundLogs(runtime) : undefined;
    const live: LiveLines = {
      reader: (reading) => runtime.live().snapshot(reading),
      rows: LOG_TAIL_ROWS,
    };

    return {
      visibleText: () => drawnRaw({ ...params, fixture, runtime, live }),
      ...(following && { settled: () => following.settled() }),
      unmount: () => {
        following?.stop();
        runtime.close();
      },
    };
  };
}

/** The frame as Ink draws it, ANSI included, for `fixture` in `runtime`. */
function drawnRaw(
  params: InkMountParams & {
    fixture: Fixture;
    runtime: ReturnType<typeof fixtureRuntime>;
    live: LiveLines;
  },
): string {
  const { catalogue, fixture, runtime, live, palette = defaultPalette, noColor = false } = params;
  const { frame = terminalFrame, bareStrings = false } = params;
  const columns = params.columns?.(fixture) ?? columnsOfWidthClass(fixture.widthClass);
  const tree = terminalViews({
    runtime,
    catalogue,
    frame: bareStrings ? frameWithBareStrings(frame) : frame,
    columns,
    palette,
    noColor,
    live,
    children: createElement(
      Box,
      { flexDirection: 'column' },
      ...screenNodes({ fixture, runtime, catalogue }),
    ),
  });

  return renderToString(tree, { columns });
}
