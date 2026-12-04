import { OutcomeCache } from '../worker-pool/outcome-cache.service.js';
import type { PoolFailure, WorkerRead } from '../worker-pool/worker-pool.types.js';
import { WorkerReader } from '../worker-pool/worker-reader.service.js';
import type { ReaderFormat } from './format-suite.types.js';
import { postingWorker, toyJob } from './toy-job.fake.js';
import type { ToyOutput } from './toy-job.types.js';

type Outcome = { text: string } | { failure: 'verdict' };

/** What a toy format decides: a text and a verdict hold for the file, everything else is retried. */
function concludeToy(output: ToyOutput | PoolFailure): WorkerRead<Outcome> {
  if (output.status === 'ok') return { text: output.value };

  return output.status === 'verdict' ? { failure: 'verdict' } : { retry: true };
}

/** A format whose worker posts the text `the text` (or a verdict), to run the reader suite on the pool's own reader. */
export const toyFormat: ReaderFormat = {
  label: 'toy file',
  document: () => new Uint8Array([1, 2, 3]),
  marker: () => 'the text',
  verdicts: ['verdict'],
  readerOver: ({ pool, workerUrl }) => {
    const cache = new OutcomeCache<Outcome>({ maxEntries: 8, maxSize: 1_000_000, sizeOf: () => 1 });
    const url = workerUrl ?? postingWorker({ message: "{ status: 'ok', value: 'the text' }" });
    const reader = new WorkerReader<Uint8Array, ToyOutput, Outcome>({
      pool,
      cache,
      jobFor: () => toyJob({ workerUrl: url }),
      conclude: concludeToy,
    });

    return { reader, cache };
  },
};
