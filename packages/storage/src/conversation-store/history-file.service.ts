import type { HistoryLog } from '@sheavly/core/store/store.types';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import { AppendLog } from './append-log.service.js';
import { storedHistoryRecordSchema } from './stored-history.validator.js';

/**
 * One session's history log, `history.jsonl`: a record a line, in `seq` order with no gaps, never
 * rewritten by the log. The next `seq` is counted from the file once (after a line cut off by a
 * crash is trimmed) and then kept, and appends go one at a time through a queue. A line is read as
 * the current shape even when an older version wrote it (`storedHistoryRecordSchema`); the log
 * does not write it again: the format chain's last step does, once, before the log is opened, and
 * a history it has not rewritten is mapped at every read.
 */
export class HistoryFile implements HistoryLog {
  readonly #log: AppendLog<HistoryRecord>;

  constructor(params: { file: string }) {
    this.#log = new AppendLog({
      file: params.file,
      schema: storedHistoryRecordSchema,
      noun: 'History',
      unit: 'record',
    });
  }

  async append(records: readonly HistoryRecord[]): Promise<void> {
    await this.#log.append(records);
  }

  async *read(from = 0): AsyncGenerator<HistoryRecord> {
    await this.#log.ready();
    yield* this.#log.read(from);
  }

  /** Forgets the count, once the folder is deleted, so a conversation made again starts at 0. */
  async forget(): Promise<void> {
    await this.#log.forget();
  }
}
