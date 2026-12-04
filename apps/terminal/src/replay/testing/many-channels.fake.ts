import path from 'node:path';
import { agentUpdated, stamped } from '@sheavly/client/testing/frames.fake';
import { FilePool } from '../file-pool.service.js';
import { readChunk } from '../read-chunk.helper.js';
import type { ChannelFile } from '../replay.types.js';
import { writeChannelFile } from './conversation.fake.js';

/**
 * Test-only: `count` channels `a1`.. `a<count>` of `perChannel` entries each in `folder`, written
 * round-robin (the entry `k` of channel `i` has `order` `k * count + i`), so the merge of them all
 * is known: channel by channel in turn, `perChannel` times over.
 */
export async function writeManyChannels(params: {
  folder: string;
  count: number;
  perChannel: number;
}): Promise<ChannelFile[]> {
  const { folder, count, perChannel } = params;
  const files: ChannelFile[] = [];

  for (let index = 1; index <= count; index += 1) {
    const channel = `a${String(index)}`;
    const entries = Array.from({ length: perChannel }, (_, k) =>
      stamped({
        entry: agentUpdated({ name: channel, n: k + 1 }),
        order: k * count + index,
        at: 1,
      }),
    );

    await writeChannelFile({ folder, channel, entries });
    files.push({ channel, file: path.join(folder, 'channels', `${channel}.jsonl`) });
  }

  return files;
}

/**
 * Test-only: a `FilePool` of `limit` places that counts its reads, and how many were in flight at
 * once (`peak`: a read holds its file from the open to the close). `beforeRead` runs inside the
 * read, first, with the file and how many reads of that file came before: a test makes a file
 * vanish there.
 */
export function spyPool(
  params: {
    limit?: number;
    beforeRead?: (read: { file: string; before: number }) => Promise<void>;
  } = {},
) {
  const reads = new Map<string, number>();
  let inFlight = 0;
  let peak = 0;
  const pool = new FilePool({
    ...(params.limit !== undefined && { limit: params.limit }),
    readChunk: async (chunk) => {
      const before = reads.get(chunk.file) ?? 0;

      inFlight += 1;
      peak = Math.max(peak, inFlight);
      reads.set(chunk.file, before + 1);

      try {
        await params.beforeRead?.({ file: chunk.file, before });

        return await readChunk(chunk);
      } finally {
        inFlight -= 1;
      }
    },
  });

  return {
    pool,
    peak: () => peak,
    /** The files that were read at least once, in the order they were first read. */
    files: () => [...reads.keys()],
    reads: () => [...reads.values()].reduce((sum, count) => sum + count, 0),
  };
}
