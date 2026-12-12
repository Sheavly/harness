/** The component types a user acts on: a click, a submit, a choice or a confirming gesture. */
export const INTERACTIVE_TYPES = ['button', 'form', 'choice', 'confirm'] as const;

/** What a component whose action is not doing anything reads as: one object, a stable snapshot. */
export const IDLE_ACTION_STATE = { status: 'idle', fieldErrors: {} } as const;

/** The fields of a state that names none. */
export const NO_FIELD_ERRORS = {} as const;

/**
 * What a component shows when an action it sent was refused for a reason with no field to put it
 * on: the spec's form-level message (a 400 the extension's schema gave, or an invocation that does
 * not fit the wire).
 */
export const INVALID_INPUT_MESSAGE = 'invalid input';

/** What a component shows when the action is not there to call (a 404, or no port wired). */
export const ACTION_NOT_AVAILABLE_MESSAGE = 'action not available';

/** What a component shows for any other failure (a 500, another status, no answer at all). */
export const ACTION_FAILED_MESSAGE = 'action failed';

/** The HTTP status of an answer that says the request was not valid. */
export const BAD_REQUEST_STATUS = 400;

/** The HTTP status of an answer that says the extension or its action is not there. */
export const NOT_FOUND_STATUS = 404;

/**
 * The most actions one runtime has in flight at once. A dispatch past it is refused as `busy`, so
 * views cannot make a UI open as many requests as they hold components.
 */
export const MAX_PENDING_ACTIONS = 16;

/** The most characters of a 400's message the runtime reads for the fields it names. */
export const MAX_ISSUE_INPUT_CHARS = 4096;

/** The most issues of a 400's message the runtime reads. */
export const MAX_ISSUES_READ = 32;

/**
 * Where a 400's message (the extension's issues, `path: message` joined by `; `) splits into one
 * issue each: only before a piece that starts with a path, so a `; ` inside a message does not.
 */
export const ISSUE_SEPARATOR_PATTERN = /; (?=[A-Za-z0-9_.()-]+: )/;

/** An issue that names a value of the invocation: `values.<field>: ...`; group 1 is the field. */
export const FIELD_ISSUE_PATTERN = /^values\.([A-Za-z0-9_]+): /;
