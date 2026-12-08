import type { ReactNode } from 'react';
import type { Palette } from '../theme/theme.types.js';

/** What `ViewEnvironment` takes: the environment's value and what is drawn inside it. */
export type ViewEnvironmentProps = ViewEnvironmentValue & { children?: ReactNode };

/**
 * What every drawing of a view reads, from the screen that shows it: how many columns it has (what
 * decides cutting; the runtime's width class decides structure), the palette of the theme, and
 * whether `NO_COLOR` is set (no colour is drawn, the text marks stay).
 */
export type ViewEnvironmentValue = {
  columns: number;
  palette: Palette;
  noColor: boolean;
};
