import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { finalReply } from '@sheavly/tools/sub-agent/sub-agent.utils';
import type { StoredReport } from './restored-reports.types.js';

/** The report a completed sub-agent's history holds: its final reply, or `empty` when it holds nothing. */
export function storedReportOfHistory(messages: readonly HistoryMessage[]): StoredReport {
  if (messages.length === 0) return { kind: 'empty' };

  return { kind: 'read', report: finalReply(messages) };
}

/**
 * What a `StoreError` from reading a sub-agent's history says of the report it owes. Only a read
 * that proved the file damaged (`damaged`: a line that is not JSON or not a record, a line past the
 * cap, a `seq` that skips) is `damaged`: the same file reads the same way next time, so a notice
 * that says its report is lost is true. Every other store failure proves nothing about the file, so
 * the report stays owed and is tried again at the next reopen: `failed` without `damaged` (the disk
 * refused the read: EIO, EACCES, a folder where the file is), `out_of_order`, `invalid`,
 * `cursor_out_of_range` and `quota` (refusals of an append or a cursor, never raised by a read of
 * a whole history, so not evidence about the file) and `not_found` (the conversation is gone or not
 * yet kept, not a sub-agent that wrote nothing).
 */
export function storedReportOfFailure(error: StoreError): StoredReport {
  if (error.reason === 'failed' && error.damaged) return { kind: 'damaged' };

  return { kind: 'unreadable' };
}
