# @sheavly/worker-pool

A bounded pool of worker threads for parsing hostile bytes off the event loop: slots, queue, deadline, heap limits, abort, a keyed result cache and de-duplication of identical in-flight jobs.

An extension that parses a hostile file format with a third-party or hand-written parser runs it
here, never on the event loop. ONE `WorkerPool` per process bounds every worker (`maxWorkers`,
a queue of `maxQueued` that waits at most `queueWaitMs`); each kind of file brings its own
`WorkerJob` (the worker file, heap limits, deadline and the parent-side check of what the worker
posts) and its own `WorkerReader`, which adds a bounded cache keyed by the SHA-256 of the bytes
(only what holds for the file is kept) and shares one parse between callers of the same bytes. The
package knows no file format. Worker threads are **not a sandbox**: the design says what that means.

```ts
import { WorkerPool } from '@sheavly/worker-pool/worker-pool/worker-pool.service';

const pool = new WorkerPool({ maxWorkers: 2, maxQueued: 16, queueWaitMs: 5000 }); // once per process
const output = await pool.run({ job, signal }); // job: { workerUrl, workerData, resourceLimits, deadlineMs, parseOutput }
await pool.close(); // when the process ends
```

A `WorkerReader` takes an optional `cacheTimeoutMs` (a number of milliseconds, e.g. `60_000`): a
read that ended in the job's own deadline is then answered again without a worker for that long,
and tried again after. Aborts, a caller's cut budget, crashes and the memory limit are never
remembered, and the permanent cache is unchanged. A pool takes an optional `onTerminateFailure`
to hear of a worker that could not be terminated.

| Module         | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `worker-pool/` | `WorkerPool` (slots, queue, deadline, heap limits, abort), `WorkerReader` (cache, in-flight de-duplication), `OutcomeCache`, `TimeoutCache`, `WORKER_POOL_DEFAULTS` (the process pool's bounds), `workerFileUrl` (the worker file beside a module, source or built), `digestOf` (the SHA-256 cache key), `textThroughReader` (a reader's answer as a text form), the job and option types, `WorkerPoolBusyError` and `WorkerPoolAbortedError` |
| `testing/`     | Fakes for tests: `testWorkerPool`, `inlineWorker` and `scriptedWorker` (a worker written inline), `toyJob`, `maxEventLoopDelayMs`, `useTrackedPools`, and the suites every format parsed in the pool passes (`describeReaderKeeps`, `describeTypeBehaviour`, `describeSharedRuns`, `describeCostlyReads`, `describeFailedAnswers`, `presentedFor`)                                                                                            |

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
