/** Why `simulate` refuses an interaction: what an author's test gets wrong, by code. */
export const SIMULATION_ERROR_CODES = [
  'unknown_component',
  'not_interactive',
  'wrong_kind',
  'unknown_field',
  'confirm_required',
  'invalid_values',
] as const;
