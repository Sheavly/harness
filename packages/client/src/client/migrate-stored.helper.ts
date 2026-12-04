import type { MigrateStoredResponse, MigrationStatus } from '@sheavly/protocol/store/store.types';
import { MigrationTimeoutError } from '../errors/client.errors.js';
import {
  MIGRATE_DEADLINE_MS,
  MIGRATE_POLL_MS,
  MIGRATE_RESEND_PAUSE_MS,
} from './migrate-stored.constants.js';
import type { MigrateStoredParams, MigrateStoredResult } from './migrate-stored.types.js';
import { isHeadersTimeout } from './migrate-stored.utils.js';
import { waitFor } from './reconnect.helper.js';

/**
 * Migrates a stored conversation and returns what it came to. The first migration of a huge
 * conversation outlasts the five minutes Node's fetch waits for response headers; the server keeps
 * migrating and a repeated call joins it, so a fetch that gave up is re-sent, never reported, until
 * `deadlineMs` (per conversation, from the first send) passes: then `MigrationTimeoutError`. Any
 * other failure is the client's typed one (`not_found`, `conversation_live` as a `RefusedError`).
 * A re-send is not the same as a first call: when one follows a timed-out call and answers
 * `has_channels`, the timed-out call was the migration that made them, so the result is `migrated`
 * with `afterTimeout: true` (`nothing_to_migrate` and `failed` pass through as they are).
 * With `onProgress`, the status is polled every `pollMs` while the call is outstanding; a poll that
 * fails is skipped, a callback that throws ends the polling, and polling is over when this settles,
 * either way.
 */
export async function migrateStored(params: MigrateStoredParams): Promise<MigrateStoredResult> {
  const { onProgress } = params;
  const polling = new AbortController();
  const polled = onProgress
    ? pollMigration({ ...params, onProgress, signal: polling.signal })
    : Promise.resolve();

  try {
    return await sendUntilDeadline(params);
  } finally {
    polling.abort();
    await polled;
  }
}

/**
 * The migration call, sent again (after `MIGRATE_RESEND_PAUSE_MS`, so a proxy that fails at once
 * is not spun on) while the fetch gives up on headers and time is left.
 */
async function sendUntilDeadline(params: MigrateStoredParams): Promise<MigrateStoredResult> {
  const {
    client,
    id,
    deadlineMs = MIGRATE_DEADLINE_MS,
    now = () => performance.now(),
    wait = waitFor,
  } = params;
  const startedAt = now();
  let timedOut = false;

  for (;;) {
    try {
      return afterAnyTimeout({
        response: await client.call('migrateStoredConversation', { id }),
        timedOut,
      });
    } catch (caughtError) {
      if (!isHeadersTimeout(caughtError)) throw caughtError;

      if (now() - startedAt >= deadlineMs) {
        throw new MigrationTimeoutError({ deadlineMs, cause: caughtError });
      }

      timedOut = true;
      // Nothing aborts this wait: the deadline above is what ends the loop.
      await wait({ ms: MIGRATE_RESEND_PAUSE_MS, signal: new AbortController().signal });
    }
  }
}

/**
 * A call that outlasted the fetch's wait can only have been a running migration, so when the
 * re-send finds the channels already there, the earlier call made them: `migrated`, flagged.
 */
function afterAnyTimeout(params: {
  response: MigrateStoredResponse;
  timedOut: boolean;
}): MigrateStoredResult {
  const { response, timedOut } = params;

  if (timedOut && response.outcome === 'has_channels') {
    return { ...response, outcome: 'migrated', afterTimeout: true };
  }

  return response;
}

/**
 * Asks for the migration's status every `pollMs` until `signal` aborts; resolves, never rejects.
 * A listener that throws is not asked again: polling ends, and the migration's own result stands.
 */
async function pollMigration(
  params: MigrateStoredParams & {
    onProgress: NonNullable<MigrateStoredParams['onProgress']>;
    signal: AbortSignal;
  },
): Promise<void> {
  const { client, id, onProgress, signal, pollMs = MIGRATE_POLL_MS, wait = waitFor } = params;

  while (!signal.aborted) {
    const status = await statusOrNothing({ client, id, signal });

    if (status && !signal.aborted && !told({ onProgress, status })) return;

    // A wait on a signal that already aborted would only run its timer out.
    if (!signal.aborted) await wait({ ms: pollMs, signal });
  }
}

/** Passes `status` to the listener; false when it threw, which is the end of its polling. */
function told(params: {
  onProgress: NonNullable<MigrateStoredParams['onProgress']>;
  status: MigrationStatus;
}): boolean {
  try {
    params.onProgress(params.status);

    return true;
  } catch (caughtError) {
    // A broken listener would break on every poll: stop asking rather than report it each second.
    const _dropped = caughtError;

    return false;
  }
}

/** One status, or none when asking failed: progress is a courtesy and never fails a migration. */
async function statusOrNothing(
  params: Pick<MigrateStoredParams, 'client' | 'id'> & { signal: AbortSignal },
): Promise<MigrationStatus | undefined> {
  const { client, id, signal } = params;

  try {
    return await client.call('getStoredConversationMigration', { id, signal });
  } catch (caughtError) {
    // Any failure is skipped, and so is the abort that ends the last poll; the next poll asks again.
    const _dropped = caughtError;

    return undefined;
  }
}
