import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { ViewEnvironmentMissingError } from '../errors/view.errors.js';
import type { ViewEnvironmentProps, ViewEnvironmentValue } from './view-environment.types.js';

const EnvironmentContext = createContext<ViewEnvironmentValue | undefined>(undefined);

/**
 * Gives every view below it the screen's columns, palette and `NO_COLOR` setting. The screen owns
 * them and passes them again on a resize, so nothing below reads the terminal itself.
 */
export function ViewEnvironment(props: ViewEnvironmentProps) {
  const { columns, palette, noColor, children } = props;
  const value = useMemo(() => ({ columns, palette, noColor }), [columns, palette, noColor]);

  return <EnvironmentContext.Provider value={value}>{children}</EnvironmentContext.Provider>;
}

/**
 * Draws `children` in the environment of the view above with `by` columns fewer: the cells a
 * container sets them in, so what measures the width sees what is left of its box.
 *
 * @throws ViewEnvironmentMissingError when no `ViewEnvironment` is above.
 */
export function NarrowedEnvironment(props: { by: number; children?: ReactNode }) {
  const environment = useViewEnvironment();
  const { by } = props;
  const value = useMemo(
    () => ({ ...environment, columns: Math.max(environment.columns - by, 0) }),
    [environment, by],
  );

  return <EnvironmentContext.Provider value={value}>{props.children}</EnvironmentContext.Provider>;
}

/**
 * The environment of the view being drawn.
 *
 * @throws ViewEnvironmentMissingError when no `ViewEnvironment` is above: a view drawn outside one has no width to keep to.
 */
export function useViewEnvironment(): ViewEnvironmentValue {
  const value = useContext(EnvironmentContext);

  if (value === undefined) throw new ViewEnvironmentMissingError();

  return value;
}
