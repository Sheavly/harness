import { createElement } from 'react';
import { renderToString } from 'ink';
import type { ResolvedView, UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';
import type { Palette } from '../theme/theme.types.js';
import { LiveViews } from '../views/live-views.component.js';
import { terminalViews } from '../views/terminal-views.helper.js';

/**
 * The rows `views` take when drawn `columns` wide through the terminal's catalogue and frame, as
 * Ink writes them (styling included). `runtime` is the one the views came from. Synchronous, so a
 * block is drawn whole before anything is printed.
 */
export function drawViews(params: {
  runtime: UiRuntime;
  views: readonly ResolvedView[];
  columns: number;
  palette: Palette;
  noColor: boolean;
}): string[] {
  const { runtime, views, columns, palette, noColor } = params;
  const tree = terminalViews({
    runtime,
    columns,
    palette,
    noColor,
    children: createElement(LiveViews, { views }),
  });

  return renderToString(tree, { columns }).split('\n');
}
