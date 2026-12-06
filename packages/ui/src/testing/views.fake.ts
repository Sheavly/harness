import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ViewComponent, ViewIssue } from '@sheavly/protocol/view/view.types';
import { normaliseView } from '../normalise/normalise.utils.js';
import { InvalidViewError } from '../simulation/simulation.errors.js';

/**
 * What the host would find wrong with an authored view: it is normalised and checked against the
 * wire exactly as `normaliseView` does, so a test fails where the host would. An empty list means
 * the view is accepted. The host's own checks (declared actions, view kinds, surfaces, `danger`
 * only under `confirm`) need the extension's manifest and belong to the host's wiring, not to
 * this package, so they are not here and this takes no manifest.
 */
export function validateView(view: unknown): ViewIssue[] {
  const result = normaliseView(view);

  return result.ok ? [] : result.issues;
}

/** The wire view of an authored one; throws `InvalidViewError`, with its issues, when refused. */
export function normalisedViewOrThrow(view: unknown): ViewComponent {
  const result = normaliseView(view);

  if (!result.ok) throw new InvalidViewError(result.issues);

  return result.view;
}

/**
 * The canonical text of what a UI will receive: `viewText` of the normalised view, so raw log
 * lines are already runs and no escape is in the text. Throws `InvalidViewError` for a view the
 * host would refuse.
 */
export function renderText(view: unknown): string {
  return viewText(normalisedViewOrThrow(view));
}
