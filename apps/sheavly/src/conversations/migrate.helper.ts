import type { ChatServer } from '../chat/chat.types.js';
import { ExitError } from '../errors/cli.errors.js';
import { splitArgs } from './args.utils.js';
import { JSON_FLAG } from './conversations.constants.js';
import type { ActionParams, ConversationsDeps, ListedConversation } from './conversations.types.js';
import { INTERRUPTED_EXIT } from './migrate.constants.js';
import type { MigrationResult } from './migrate.types.js';
import { MigrationProgress } from './migrate-progress.service.js';
import { lastWord, summaryText } from './migrate-lines.utils.js';
import { migrateOne } from './migrate-one.helper.js';
import { selectForMigration } from './migrate-select.utils.js';
import { tallyOf } from './migrate-tally.utils.js';
import { selectServer } from './select-server.helper.js';
import { listStored } from './stored.helper.js';

/** What `migrateEach` came to: each result, and whether a Ctrl+C left conversations unprocessed. */
type MigrationRun = { results: MigrationResult[]; interrupted: boolean };

/**
 * Migrates the conversations of `selected` one at a time, in the order given, showing each one's
 * progress on stderr unless `quiet`. A signal that aborts stops the next from starting: the one
 * running finishes on the server whatever this process does, so its call is never cut short. The
 * run is `interrupted` only when that left a conversation unprocessed: a Ctrl+C after the last one
 * was done changes nothing.
 */
async function migrateEach(params: {
  server: ChatServer;
  selected: readonly ListedConversation[];
  quiet: boolean;
  deps: ConversationsDeps;
  signal: AbortSignal;
}): Promise<MigrationRun> {
  const { server, selected, quiet, deps, signal } = params;
  const results: MigrationResult[] = [];

  for (const [position, conversation] of selected.entries()) {
    if (signal.aborted) return { results, interrupted: true };

    if (conversation.status === 'open') {
      results.push({ id: conversation.id, kind: 'live' });
      continue;
    }

    const progress = quiet
      ? undefined
      : new MigrationProgress({
          place: { index: position + 1, count: selected.length, id: conversation.id },
          finishedBefore: results.length,
          write: deps.streams.err,
          environment: deps.migration,
        });
    const result = await migrateOne({
      server,
      id: conversation.id,
      ...(progress ? { onProgress: (status) => progress.update(status) } : {}),
    });

    progress?.finish(lastWord(result));
    results.push(result);
  }

  return { results, interrupted: false };
}

/**
 * `migrate [id…] [--json]`: gives the stored conversations that predate the channel layout their
 * channels (`POST /stored-conversations/{id}/migrate`), oldest first so a Ctrl+C leaves the newest,
 * the ones most likely to be resumed, still to do. With ids, only those. A running conversation is
 * skipped and counted; a failure is counted under its reason and does not stop the run. Progress
 * goes to stderr (a bar on a terminal, plain lines otherwise, none with `--json`), the summary to
 * stdout. Exit 1 when anything failed; the first Ctrl+C stops after the conversation in hand and
 * exits 130, with `interrupted` in the summary, unless every conversation was already processed.
 */
export async function migrateConversations(params: ActionParams): Promise<void> {
  const { args, env, deps } = params;
  const { given, words } = splitArgs({ action: 'migrate', args, flags: [JSON_FLAG] });
  const { server } = await selectServer({ env, findServer: deps.findServer });
  const selected = selectForMigration({ stored: await listStored(server), inputs: words });
  const json = given.has(JSON_FLAG);
  const interrupt = deps.migration.watchInterrupt();

  try {
    const { results, interrupted } = await migrateEach({
      server,
      selected,
      quiet: json,
      deps,
      signal: interrupt.signal,
    });
    const tally = tallyOf({ results, interrupted });

    deps.streams.out(
      json ? `${JSON.stringify(tally)}\n` : summaryText({ tally, count: selected.length }),
    );

    if (tally.interrupted) throw new ExitError({ code: INTERRUPTED_EXIT });

    if (tally.failed.length > 0) throw new ExitError({ code: 1 });
  } finally {
    interrupt.stop();
  }
}
