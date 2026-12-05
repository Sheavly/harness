import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { SIMULATION_ERROR_CODES } from './simulation.constants.js';
import type { ActionInvocation } from '../invocation/invocation.types.js';

export type SimulationErrorCode = (typeof SIMULATION_ERROR_CODES)[number];

/** A component of the normalised view and, when it is a confirm's child, that confirm's id. */
export type IndexedComponent = { component: ViewComponent; gatedBy?: string };

/** The component types a user can interact with. */
export type InteractiveType = 'button' | 'form' | 'choice' | 'confirm';

/**
 * A view as a user would use it, for a test: each interaction returns the exact
 * `ActionInvocation` the runtime would send for it, or throws a `SimulationError` saying what
 * the test did that a user could not.
 */
export type Simulation = {
  /** Presses a button (also one in a section's actions or a table row's actions). */
  click(id: string): ActionInvocation;
  /** Types or sets one field of a form; the form keeps it until it is submitted. */
  fill(id: string, field: string, value: unknown): void;
  /** Submits a form with the values filled so far (and the fields' defaults). */
  submit(id: string): ActionInvocation;
  /** Picks options of a choice: their `value`s, as many as the choice allows. */
  choose(id: string, values: readonly string[]): ActionInvocation;
  /**
   * Presses the confirming button of a `confirm`, which sends its child's action: a button
   * child as it is, a form child with the values filled so far, a choice child with `values`.
   */
  confirm(id: string, values?: readonly string[]): ActionInvocation;
};
