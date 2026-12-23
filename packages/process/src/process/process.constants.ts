/** Maximum returned preview size; original output still reaches pipes and output callbacks. */
export const MAX_OUTPUT_CHARS = 30_000;

/** How long a stopped command gets to exit after SIGTERM before its group is sent SIGKILL. */
export const KILL_GRACE_MS = 20_000;

/**
 * How long after a stopped command exited we wait for its output pipes to close. A descendant
 * that left the group can hold them open forever, and `close` would then never fire.
 */
export const PIPE_DRAIN_MS = 1_000;

/** Env vars that look like secrets are not passed to commands. */
export const SECRET_ENV = /KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL/i;
