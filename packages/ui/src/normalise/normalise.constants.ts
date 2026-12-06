/**
 * The most serialized bytes of an authored view `normaliseView` looks at. Larger than the wire
 * cap (48 KiB) because normalising shrinks some of it (a raw log line of 4,000 characters of
 * escapes becomes a few runs), and still small enough that the work before the cap is checked
 * stays bounded.
 */
export const MAX_AUTHORED_BYTES = 1_048_576;

/** The property that holds the components inside each container: where the pipeline descends. */
export const CONTAINER_CHILD_KEYS: Readonly<Record<string, string>> = {
  stack: 'children',
  section: 'children',
  list: 'items',
};

/** The name of the rule that turns raw inline log lines into runs. */
export const LOG_LINES_RULE = 'log-lines';
