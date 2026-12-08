declare const safeTextBrand: unique symbol;

/**
 * Text that is safe to write to a terminal: every control, escape, bidi and zero-width character in
 * it is shown as a visible code. A terminal concept (the web UI has its own), made only by
 * `plainTerminalText`; the views draw nothing else, so a raw string is a type error there.
 */
export type SafeText = string & { readonly [safeTextBrand]: true };
