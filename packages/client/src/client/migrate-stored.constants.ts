/**
 * How long `migrateStored` keeps re-sending the migration of one conversation after the fetch gave
 * up waiting for the server's answer: the server goes on migrating, so this is how long a person
 * waits for the biggest conversation.
 */
export const MIGRATE_DEADLINE_MS = 1_800_000;

/** How long `migrateStored` pauses before it re-sends a call the fetch gave up on. */
export const MIGRATE_RESEND_PAUSE_MS = 1000;

/** How often `migrateStored` asks how far the migration is while it waits for the answer. */
export const MIGRATE_POLL_MS = 1000;

/** The `code` of undici's error when the server sent no response headers in time (five minutes). */
export const HEADERS_TIMEOUT_CODE = 'UND_ERR_HEADERS_TIMEOUT';

/** The longest chain of `cause`s read when looking for the timeout, so a cycle ends. */
export const CAUSE_CHAIN_LIMIT = 10;
