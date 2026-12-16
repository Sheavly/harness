import { rm } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { openConversationStore } from '@sheavly/storage/conversation-format/open-conversation-store.helper';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';
import { scanFormatCensus } from '../scan-format-census.helper.js';

const { keptOnDisk } = useCopyFolders();

/** A conversation the real runtime kept, turned into an earlier form by removing what it did not have. */
async function earlierForm(remove: string[]) {
  const kept = await keptOnDisk();
  const folder = path.join(kept.workspace, 'conversations', kept.id);

  for (const name of remove) await rm(path.join(folder, name), { recursive: true, force: true });

  return kept;
}

/** The conversation made current by the real store, as the backend opens it. */
const makeCurrentByTheChain = async (kept: { workspace: string; id: ConversationId }) =>
  openConversationStore({ folder: kept.workspace, onProblem: () => undefined }).makeCurrent(
    kept.id,
  );

describe('the census against the chain it predicts', () => {
  it('counts a stream-only conversation below current and not stuck, and the chain makes it current', async () => {
    const kept = await earlierForm(['channels', 'format.json']);

    expect(await scanFormatCensus(kept.workspace)).toMatchObject({
      versions: [{ version: 0, stamped: 0, inferred: 1 }],
      below: 1,
      pending: 1,
      stuck: 0,
    });
    expect(await makeCurrentByTheChain(kept)).toMatchObject({ from: 0, current: true });
    expect(await scanFormatCensus(kept.workspace)).toMatchObject({ current: 1, below: 0 });
  });

  it('counts channels with no tree below current and not stuck, and the chain gives it its tree', async () => {
    const kept = await earlierForm([path.join('channels', 'tree.jsonl'), 'format.json']);

    expect(await scanFormatCensus(kept.workspace)).toMatchObject({
      versions: [{ version: 1, stamped: 0, inferred: 1 }],
      below: 1,
      pending: 1,
      noUsableTree: 1,
    });
    expect(await makeCurrentByTheChain(kept)).toMatchObject({ from: 1, current: true });
    expect(await scanFormatCensus(kept.workspace)).toMatchObject({ current: 1, noUsableTree: 0 });
  });

  it('counts a stream with no index as stuck before the first step, and the chain refuses it there too', async () => {
    const kept = await earlierForm(['channels', 'format.json', 'index.json']);

    expect(await scanFormatCensus(kept.workspace)).toMatchObject({
      stuck: 1,
      stuckBefore: [{ step: 'stream-to-channels', count: 1 }],
    });
    await expect(makeCurrentByTheChain(kept)).rejects.toMatchObject({ format: 'not_current' });
    expect(await scanFormatCensus(kept.workspace)).toMatchObject({
      below: 1,
      stuck: 1,
      stuckBefore: [{ step: 'stream-to-channels', count: 1 }],
    });
  });
});
