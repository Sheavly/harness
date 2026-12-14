import type { ActionState } from './action.types.js';

/** The state of a component whose action failed or was refused: the fixed messages only. */
export function errorState(params: {
  error?: string;
  fieldErrors: Readonly<Record<string, string>>;
}): ActionState {
  const { error, fieldErrors } = params;

  return { status: 'error', ...(error !== undefined && { error }), fieldErrors };
}
