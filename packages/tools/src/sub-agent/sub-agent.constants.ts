/** The longest a reference given to `start_agent` may be: a uuid is 36, so this is generous, not a guess at one. */
export const MAX_REFERENCE_CHARS = 64;

/**
 * How the loop answers a call to a tool that is not there (`runTool` in core): this, then the
 * name. A restored sub-agent's history may hold such calls, a name the model made up.
 */
export const UNKNOWN_TOOL_PREFIX = 'Unknown tool: ';

/** What a parent is handed when a sub-agent finished without writing any text. */
export const NO_REPLY = '(the sub-agent finished without a reply)';
