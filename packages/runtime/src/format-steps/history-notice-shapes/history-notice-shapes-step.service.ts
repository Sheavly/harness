import type { ConversationFiles, FormatStep, StepContext } from '@sheavly/core/store/format.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { BACKUP_SUFFIX, HISTORY_NOTICE_SHAPES_NAME } from './history-notice-shapes.constants.js';
import type { RewriteRecord } from './history-notice-shapes.types.js';
import { changedText } from './history-notice-shapes-line.utils.js';
import { scanHistories } from './history-notice-shapes-scan.helper.js';
import { areHistoriesRewritten } from './history-notice-shapes-verify.helper.js';

/**
 * The step from version 4 to version 5: a history that holds a notice in an older shape is rewritten
 * in today's. What the history reader's mapping does line by line at every read, for ever, is done
 * once, when the conversation is first opened, to `history.jsonl` and each
 * `agents/<session>.history.jsonl`.
 *
 * THE DECISION: A REWRITE IN PLACE, OF THE FILES THAT NEED IT. The mapping is the one workaround
 * left in the readers, and the layer after the steps deletes it, so the files it maps must be gone
 * by then. A history is the one large file of a conversation (tens of MB, a few GB at most), so the
 * step reads each one once, a line at a time, and parses only the lines that name a notice; a
 * history with no old notice is never written, copied or touched, which is nearly every one. Only
 * the lines in the old shape are written again, from their JSON, and every other line is copied as
 * the bytes it has, so no key moves and no number is formatted again; `seq` is in the line and is
 * never changed, so the count and the order of the lines are what they were.
 *
 * THE FILE. A file with an old line is written whole beside itself (`<name>.replace`), made
 * durable and renamed over the old one (the files' `rewriteTextLines`), after the old bytes were
 * kept as `<name>.before-5`: a second name of the same file (a hard link, so no copy is made) when
 * the file system links, a copy of it when it does not (FAT, some network and bind mounts), which
 * costs disk for the rewritten files only. The old bytes stay until the user removes that file
 * (nothing runs again for a conversation at version 5, so no later open could); a step that finds
 * one there keeps it and does not compare with it: it can be older than the file the run read (a
 * rerun after appends, or a copy the user kept).
 *
 * NOT OPTIONAL. A failed rewrite refuses the conversation, which stays at version 4 with nothing
 * changed and is asked again when its files change. The old shape would still be readable, so
 * `optional` would be allowed by that rule alone; it is not used because an optional step lets the
 * conversation open, writers then append to its history, and the failure memory asks the step
 * again when those files change. `rewritesWritableFiles` (below) now stops the runner from asking
 * again in the same process, so a failure would no longer rewrite a live file; the step stays
 * not optional all the same, since a read-only disk or a full quota would then leave a conversation
 * open at version 4 for good with its old shapes, and refusing it, before any writer exists, is the
 * smaller surprise. The cost is availability: while the rewrite cannot be made (a read-only disk, a
 * quota), a conversation whose history holds an old shape is refused, though the live reader could
 * still read it.
 *
 * NEVER A LIVE FILE. The step carries `rewritesWritableFiles`: once a conversation was opened
 * without it (an earlier step, or this one, had nothing to do yet), the runner does not ask it
 * about that conversation again until the process restarts, so a history a writer appends to is
 * never renamed over. A last line with no newline is a write cut off by a crash, which the writer
 * trims at its next open: it is not a record, the scan does not look at it, and a rewrite copies it
 * through as the bytes it has, without a newline.
 *
 * WHAT IS LEFT ALONE. A conversation with a history that is damaged (a line that could be a notice
 * and is not a JSON record, or is past the line limit) or whose main history is a symbolic link (a
 * rename would replace the link and leave its target as it was) is not touched at all: the step
 * does not apply and is not satisfied, so it stays at version 4 and the tolerant reader reads it as
 * it does today. Nothing is refused for it. A sub-agent history that is a link is not listed, so it
 * is not looked at.
 *
 * THE FROZEN SHAPES. The step imports no live schema and no reader's mapping: the old shape and
 * what it becomes are in `history-notice-shapes-line.utils.ts`, and the written shape is what its
 * `verify` checks (no snapshot without a `kind`, `seq` as it was, every other line as it was).
 */
export class HistoryNoticeShapesStep implements FormatStep {
  readonly name = HISTORY_NOTICE_SHAPES_NAME;
  readonly from = 4;
  readonly to = 5;
  readonly rewritesWritableFiles = true as const;
  /**
   * What each conversation's last run rewrote, from `run` to `verify` of the same run, as one small
   * record per history. One process serves a home and a conversation is upgraded by one caller at
   * a time; `verify` removes the entry, and a run that threw leaves none for `verify` to find.
   */
  readonly #rewritten = new Map<ConversationId, Map<string, RewriteRecord>>();

  /** Some history has a notice in the old shape and none is damaged. Reads every history once. */
  async applies(files: ConversationFiles): Promise<boolean> {
    const { old, damaged } = await scanHistories(files);

    return old.length > 0 && !damaged;
  }

  /** Every history is in today's shape (a conversation with none is, vacuously). A damaged one is not. */
  async satisfied(files: ConversationFiles): Promise<boolean> {
    const { old, damaged } = await scanHistories(files);

    return old.length === 0 && !damaged;
  }

  /**
   * Rewrites each history that has an old notice, one after the other, each by its own
   * temporary file; a history that went in between, or went damaged, leaves nothing to write and
   * `verify` then refuses the result.
   */
  async run(params: { files: ConversationFiles; context: StepContext }): Promise<void> {
    const { files, context } = params;
    const { old, damaged } = await scanHistories(files);

    if (damaged) return;

    const rewritten = new Map<string, RewriteRecord>();

    for (const [done, name] of old.entries()) {
      context.progress({ done, total: old.length });
      rewritten.set(name, await this.#rewrite({ files, name }));
    }

    context.progress({ done: old.length, total: old.length });
    this.#rewritten.set(files.id, rewritten);
  }

  /** Rewrites one history, and records how many lines it read and whether its backup is this run's. */
  async #rewrite(params: { files: ConversationFiles; name: string }): Promise<RewriteRecord> {
    const { files, name } = params;
    const backup = `${name}${BACKUP_SUFFIX}`;
    const backupWasThere = await files.exists(backup);
    let lines = 0;

    await files.rewriteTextLines({
      name,
      backup,
      change: (text) => {
        lines += 1;

        return changedText(text);
      },
    });

    return { lines, backupCreated: !backupWasThere };
  }

  /**
   * True when no history has an old notice and each history this run rewrote has the lines it read
   * and, where the run made the original's backup, is that original with its old notices mapped.
   */
  async verify(files: ConversationFiles): Promise<boolean> {
    const rewritten = this.#rewritten.get(files.id) ?? new Map<string, RewriteRecord>();

    this.#rewritten.delete(files.id);

    return areHistoriesRewritten({ files, rewritten });
  }
}
