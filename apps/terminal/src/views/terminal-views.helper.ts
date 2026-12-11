import { createElement, type ReactNode } from 'react';
import { UiRuntimeProvider } from '@sheavly/ui-react/provider/provider.helper';
import type { ViewErrorReport, ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { Palette } from '../theme/theme.types.js';
import { LiveLinesProvider } from './live-lines.component.js';
import type { LiveLines } from './live-lines.types.js';
import { terminalBlock } from './safe-lines.utils.js';
import { terminalCatalogue } from './terminal-catalogue.utils.js';
import { ViewEnvironment } from './view-environment.component.js';
import { terminalFrame } from './view-frame.component.js';
import { ViewText } from './view-text.component.js';
import { VIEW_FAILED_TEXT } from './views.constants.js';

/**
 * The tree an app draws views in: `children` (its `Surface`s or its own placement with `useViews`)
 * under the runtime's provider, with the terminal's catalogue and attribution frame, in an
 * environment of the screen's columns, palette and `NO_COLOR`. The app owns the runtime (and
 * closes it) and passes the columns again on a resize; the runtime's width class is fixed when it
 * is created. A view whose component throws is drawn as `VIEW_FAILED_TEXT` in its frame and
 * reported to `onViewError`, which gets no error text. `catalogue` and `frame` are for a test of
 * another catalogue or frame; the terminal's are the default. `live` gives the logs bound to a
 * source the lines the screen follows for them; without it they are drawn as the name of the node.
 */
export function terminalViews(params: {
  runtime: UiRuntime;
  columns: number;
  palette: Palette;
  noColor: boolean;
  children?: ReactNode;
  catalogue?: Catalogue<ReactNode>;
  frame?: ViewFrameRender;
  onViewError?: (report: ViewErrorReport) => void;
  live?: LiveLines;
}): ReactNode {
  const { runtime, columns, palette, noColor, onViewError, live } = params;
  const { catalogue = terminalCatalogue, frame = terminalFrame } = params;
  const children = live
    ? createElement(LiveLinesProvider, { lines: live }, params.children)
    : params.children;

  return createElement(
    ViewEnvironment,
    { columns, palette, noColor },
    createElement(
      UiRuntimeProvider,
      {
        runtime,
        catalogue,
        frame,
        failed: createElement(ViewText, { text: terminalBlock(VIEW_FAILED_TEXT), dim: true }),
        onViewError,
      },
      children,
    ),
  );
}
