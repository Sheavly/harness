import type { ViewIssue } from '@sheavly/protocol/view/view.types';
import type { SimulationErrorCode } from './simulation.types.js';

/**
 * An author's test asked for something a user could not do: an id the view lacks, a component
 * that cannot be used that way, a gated child pressed without its `confirm`, values a form or
 * choice would refuse. The message names the component, never a value.
 */
export class SimulationError extends Error {
  override name = 'SimulationError';

  constructor(
    readonly code: SimulationErrorCode,
    message: string,
  ) {
    super(message);
  }
}

/** A view the host would refuse: `renderText` and `simulate` need one that normalises. */
export class InvalidViewError extends Error {
  override name = 'InvalidViewError';

  constructor(readonly issues: readonly ViewIssue[]) {
    super(
      `the view is refused: ${issues.map(({ code, path }) => `${code} at ${path}`).join('; ')}`,
    );
  }
}
