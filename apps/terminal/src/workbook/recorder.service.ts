import { createWriteStream, type WriteStream } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import { now } from '@sheavly/core/clock/clock.helper';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { WorkbookStoreError } from '../errors/workbook.errors.js';
import { evidenceOfEntry } from './evidence.utils.js';
import type { CaptureReport, RunEvent, RunMeta, RunPaths, RunResult } from './workbook.types.js';
import { channelLogLine } from './workbook.utils.js';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';

/**
 * Captures everything one run outputs, into its run folder, as it happens: every entry of the
 * conversation's channels, as it arrived (`channels.jsonl`), the events a check reads, made from
 * those entries (`events.jsonl`, see `evidenceOfEntry`), the terminal transcript, and at the end
 * the conversation and a result. The backend appends each model call (full request) to the run's
 * `model-calls.jsonl` itself. Files are appended line by line, so if the process dies mid-run,
 * everything up to that moment is on disk (`result.json` is then missing: unfinished).
 */
export class RunRecorder {
  readonly #events: WriteStream;
  readonly #channels: WriteStream;
  readonly #transcript: WriteStream;
  #closed: Promise<void> | undefined;
  #counts = { events: 0, toolCalls: 0, toolErrors: 0 };
  #agents = 0;
  readonly #omittedTools: string[] = [];
  #lastEvent: string | undefined;
  readonly #startedAt = now();

  constructor(private readonly paths: RunPaths) {
    this.#events = createWriteStream(paths.events);
    this.#channels = createWriteStream(paths.channels);
    this.#transcript = createWriteStream(paths.transcript);
  }

  /** Closes recording even when setup failed before a result could be saved. */
  async dispose(): Promise<void> {
    await this.#closeFiles();
  }

  #closeFiles(): Promise<void> {
    this.#closed ??= Promise.all([this.#events, this.#channels, this.#transcript].map(close)).then(
      () => undefined,
    );

    return this.#closed;
  }

  /** Writes `run.json`: what this run is, before anything happens. */
  async start(meta: RunMeta): Promise<void> {
    await writeFile(this.paths.meta, `${JSON.stringify(meta, null, 2)}\n`);
  }

  /**
   * One entry of the conversation's channels, in the order it arrived: kept as it is, one line of
   * `channels.jsonl`, and the events a check reads of it are kept in `events.jsonl`.
   */
  entry(entry: AttachedSource): void {
    this.#channels.write(channelLogLine(entry));

    if (entry.type === 'opened' && 'node' in entry && entry.node.kind === 'agent') this.#agents++;

    for (const event of evidenceOfEntry({ entry, seq: this.#counts.events })) this.#event(event);
  }

  #event(event: RunEvent): void {
    this.#counts.events++;
    this.#lastEvent = `#${event.seq} ${event.type}`;

    if (event.type === 'tool_result') {
      this.#counts.toolCalls++;

      if (event.omitted) this.#omittedTools.push(event.call.name);

      if (event.message.role === 'tool' && event.message.isError) this.#counts.toolErrors++;
    }

    this.#events.write(`${JSON.stringify(event)}\n`);
  }

  /** Everything printed to the terminal, unchanged. */
  transcript(text: string): void {
    this.#transcript.write(text);
  }

  /**
   * Writes the conversation and `result.json`, and closes every stream. Called on every ending,
   * including failures, so a failed run still has its result. The model calls are counted from the
   * file the backend wrote.
   */
  async finish(params: {
    outcome: RunResult['outcome'];
    error?: string | undefined;
    messages: HistoryMessage[];
    /** How complete the recording is; unset when the run ended before it could be told. */
    capture?: CaptureReport | undefined;
  }): Promise<RunResult> {
    const { outcome, error, messages, capture } = params;

    await this.#closeFiles();

    const result: RunResult = {
      outcome,
      ...(error !== undefined && { error }),
      endedAt: now(),
      durationMs: now() - this.#startedAt,
      ...this.#counts,
      modelCalls: await countLines(this.paths.modelCalls),
      sessions: this.#agents,
      messages: messages.length,
      ...(this.#lastEvent !== undefined && { lastEvent: this.#lastEvent }),
      omittedResults: this.#omittedTools.length,
      ...(this.#omittedTools.length > 0 && { omittedResultTools: [...this.#omittedTools] }),
      ...(capture !== undefined && { capture }),
    };

    await writeFile(this.paths.messages, `${JSON.stringify(messages, null, 2)}\n`);
    await writeFile(this.paths.result, `${JSON.stringify(result, null, 2)}\n`);

    return result;
  }
}

function close(stream: WriteStream): Promise<void> {
  return new Promise((resolve) => stream.end(resolve));
}

/** How many lines `file` has: none when the backend never wrote it (no model call was made). */
async function countLines(file: string): Promise<number> {
  try {
    return (await readFile(file, 'utf8')).split('\n').filter(Boolean).length;
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return 0;
    throw new WorkbookStoreError({ file, cause: caughtError });
  }
}
