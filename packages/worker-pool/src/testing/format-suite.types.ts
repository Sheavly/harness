import type { AttachmentType } from '@sheavly/core/attachment/attachment.types';
import type { Extension } from '@sheavly/extension/extension/extension.types';
import type { WorkerPool } from '../worker-pool/worker-pool.service.js';

/** What every format's reader is, to a suite: reads by key, closes its pool, counts parses in flight. */
export type FormatReader = {
  read(params: { key: string; input: Uint8Array; signal: AbortSignal }): Promise<object>;
  close(): Promise<void>;
  readonly inFlight: number;
};

/**
 * What the suite of a reader needs of a format: documents of it, the statuses a worker may post as
 * its own verdict, and a reader over a pool. The pool's own tests use a toy format for it.
 */
export type ReaderFormat = {
  /** What a test title calls a file of this format: `PDF`, `workbook`. */
  label: string;
  /** A document of this format that reads as text holding `marker(index)`. */
  document: (index: number) => Uint8Array;
  marker: (index: number) => string;
  /** The statuses a worker may post as its own verdict on the file, which the reader keeps. */
  verdicts: string[];
  /** A reader over `pool` that runs `workerUrl` when given, with a small cache a test can look into. */
  readerOver: (params: { pool: WorkerPool; workerUrl?: URL | undefined }) => {
    reader: FormatReader;
    cache: { readonly entries: number };
  };
};

/**
 * One attachment format parsed in the shared pool (a PDF, a workbook), as the suites that every such
 * format must pass see it. A suite is written once and run for each format, so a lifecycle the
 * formats share (the cache keeps only what holds for the file, identical reads are one, a closed
 * pool is a retry note, an abort stops the worker) is tested through each format's own wiring, and
 * a new format is one entry here.
 */
export type FormatUnderTest = ReaderFormat & {
  /** The attachment type's name, `<extension>.<name>`. */
  typeName: string;
  mediaType: string;
  fileName: string;
  /** Bytes that pass `inspect` and that the reader says are unreadable, and the message the type fails with. */
  unreadable: { bytes: Uint8Array; message: string };
  /** The fixed line the text is when the read could not finish this time. */
  retryLine: string;
  /** JavaScript source of the message a worker posts for a read that gave `text`. */
  okMessage: (text: string) => string;
  /** The format's time literals, which must stay inside the core's. */
  budgets: { deadlineMs: number; callBudgetMs: number };
  extension: (options: { reader?: FormatReader | undefined }) => Extension;
  type: (reader: FormatReader) => AttachmentType;
  /** Runs `bytes` through `pool` as this format's job (no reader, no cache). */
  runJob: (params: {
    pool: WorkerPool;
    bytes: Uint8Array;
    signal?: AbortSignal | undefined;
    deadlineMs?: number | undefined;
  }) => Promise<{ status: string }>;
  /** Bytes that cost a great deal to read: more than a second, an honest document of this format. */
  costly: () => Uint8Array;
  /** Bytes the upload refuses (not the format, encrypted, cut short). */
  refused: Uint8Array[];
};
