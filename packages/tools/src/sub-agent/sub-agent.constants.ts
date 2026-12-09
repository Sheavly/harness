/** The longest a reference given to `start_agent` may be: a uuid is 36, so this is generous, not a guess at one. */
export const MAX_REFERENCE_CHARS = 64;

/** What a parent is handed when a sub-agent finished without writing any text. */
export const NO_REPLY = '(the sub-agent finished without a reply)';
