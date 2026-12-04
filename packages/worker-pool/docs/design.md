# Design

How this workspace works inside, why it is built this way, and how to extend it. Keep the README
to what it is for, its public API and an example; what goes deeper goes here, one topic per file,
each linked from the README.

## Why a package

The `pdf` extension had this machinery as its own; the `spreadsheet` extension needs the same
(hostile bytes, a parser that must never run on the event loop), and two copies would drift. An
extension may not import another extension, so the generic part lives here and each extension
brings only what is about its format: the worker file, its limits, the check of what the worker
posts and what is worth keeping.

## What is here

- **`WorkerPool`**: each job runs in a fresh `worker_thread`, one job per worker, terminated when it
  answers, when the deadline passes or when the caller's signal aborts. Nothing of one job
  survives into the next. `maxWorkers` run at once; the rest wait in a FIFO queue of `maxQueued`
  for at most `queueWaitMs`, then `WorkerPoolBusyError` (a full queue and a closed pool are the
  same error: not about the bytes). The slot is released after the worker is gone, so live workers
  never pass the bound, even for one that is ending. A slot granted to a job whose signal has
  aborted, or after `close`, starts no worker. The worker's deadline is the job's, or what is left
  of its `budgetMs` after the queue wait, if less, so a caller with its own timer is answered
  before it. A worker has `resourceLimits` (heap and stack), an empty `env`, and its stdout and
  stderr are dropped.
- **The worker's answer is data.** `job.parseOutput` checks what the worker posted, in the
  parent, once, and returns the caller's own union or `{ status: 'failed' }`. The pool itself
  answers `timeout` (deadline), `memory` (`ERR_WORKER_OUT_OF_MEMORY`) and `failed` (a crash, an
  `exit` without an answer, a message that cannot be read). An `exit` after an answer changes
  nothing. A check that throws is a bug of the job, so it rejects the run instead of being taken
  for a verdict on the file.
- **`WorkerReader`** puts one cache and one in-flight table in front of the pool for one kind of
  file. `conclude` decides what holds for the file (kept) and what is only about this attempt
  (`retry`, never kept, so a busy machine does not make a good file unreadable for ever). Callers
  that ask for the same SHA-256 while a parse runs share it, each with its own signal; the parse is
  aborted (its worker terminated) only when the last waiter aborts, and is dropped from the table
  at once so a later caller starts a new one. A busy pool is `retry`.
- **`OutcomeCache`**: least recently used first, bounded by entries and by a size the caller
  defines (`sizeOf`); a result larger than the whole budget is not kept.
- **The timeout cache** (opt in, `cacheTimeoutMs` in the reader's options, off when absent or 0): a
  `TimeoutCache` of at most `TIMEOUT_CACHE_MAX_ENTRIES` keys, by the same SHA-256 as the outcome
  cache, that remembers for `cacheTimeoutMs` that a read ended in the job's own deadline, so a file
  that is costly to parse does not cost a whole deadline (and a worker slot) on every model call.
  Within the time to live the read is answered as it was (what `conclude` said, `retry`) without a
  worker; after it the file is tried again. Only a real worker deadline is kept: the pool marks a
  `timeout` that came from the caller's `budgetMs` running out with `cutByBudget`, and an abort
  rejects before the cache sees it, so neither is kept; a crash, `memory` and `failed` are not
  either. Any later answer to the same bytes forgets the entry, and a success goes to the permanent
  cache as always. The permanent `OutcomeCache` is unchanged: a timeout never goes in it. Time is
  `performance.now()` unless the reader is given `now` (a test's clock). Entries share one lifetime,
  so when full the oldest, which is also the first to expire, is dropped.
- **A worker that cannot be terminated** is reported to `WorkerPoolOptions.onTerminateFailure` and
  goes no further: the job has its answer, the slot is released, and no rejection is left
  unhandled. The app that creates the pool wires it to its logger; the package logs nothing.
- **`workerFileUrl`**: the worker file beside the calling module, `.ts` when run from source (Node
  strips the types), `.js` once built. Node resolves a worker's imports itself, and from source it
  resolves no `.js` for a `.ts` file, so a worker's code either is one file that imports only its
  parser and types (the PDF's) or imports its own siblings with their real `.ts` name, which
  `rewriteRelativeImportExtensions` (in `tsconfig.base.json`) lets every workspace accept and the
  build rewrite to `.js` (the spreadsheet's).
- **`digestOf` and `textThroughReader`**: the cache key (SHA-256 of the bytes, off the event loop)
  and the common shape of a format's text form over a reader: a text is the text, `retry` is a
  fixed line for the model, a verdict is the format's own fixed error.

## Adding a format

A format brings a worker file, a job (`workerData`, heap limits, deadline, a call budget below the
core's time, and the parent-side check of what the worker posts), a `conclude` (what holds for the
file and is kept, and what is only about this attempt) and a reader over the process's one pool;
nothing else. It is tested by passing the suites of this package's `testing/` (one `FormatUnderTest`
entry: what the reader keeps, identical reads, one reader for every run, the retry note against the
core's time, an abort and a deadline on a costly document, the refusals of an upload, and the answers
a worker may post that are not answers), plus its own parser's adversarial cases. `harness/no-direct-worker`
fails a `new Worker(…)` anywhere else.

## One pool per process

The bound on workers is global only if every reader runs on the same `WorkerPool` instance: the
backend creates one and gives it to the PDF and the spreadsheet readers. A PDF and a workbook then
queue behind each other. That is the intended trade: a hostile file costs at most the pool's
workers, whatever the mix of formats. A reader built over a shared pool closes the pool when
closed, so the app that created the pool closes it once, at shutdown.

## What a worker thread is not

A worker thread is not a sandbox: same filesystem, network and user as the process. It bounds time,
heap and event-loop blocking. `ArrayBuffer` memory is not counted by the heap limit; a job that
inflates data must bound its own output (the spreadsheet worker does). A stronger boundary (a
low-privilege process, Node's permission model) is not built here.

**Known limit: output is checked after it is cloned.** Because the heap limit does not cover
`ArrayBuffer`s and the parent runs `parseOutput` only on what `postMessage` has already
structured-cloned into the parent, a hostile worker can post up to 256 MiB (the largest
`ArrayBuffer` V8 allows here) before any check refuses it. This is bounded, not fixed: the worker
dies at its deadline, and at most `maxWorkers` (2) run at once, so the most that is held at a time
is a few hundred MiB per worker, released once the message is dropped. A fix would need the size
bound in the worker's own thread or a process boundary.
