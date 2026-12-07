/**
 * What an approval whose preview does not fit says, longest first: the first that fits the width is
 * drawn, so the words are whole, never cut mid-word. The last ones, for the narrowest screens,
 * end with `…` and keep what Esc does.
 */
export const APPROVAL_UNFIT_HINTS = [
  'Preview does not fit. Enlarge terminal or Esc to skip.',
  'Preview does not fit. Esc to skip.',
  'Does not fit. Esc to skip.',
  'No fit. Esc skips.',
  'No fit. Esc…',
  'Esc skips…',
  'Esc…',
  '…',
] as const;

/** The working indicator's spinner, one frame after another; reduced motion shows `●` instead. */
export const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
