import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { SkippedEntryTally } from '@sheavly/runtime/migration/pre-channel/pre-channel-skipped.service';
import { builtChannels } from '@sheavly/runtime/testing/pre-channel-set.fake';
import { sourcesOf, story } from '@sheavly/runtime/testing/pre-channel-story.fake';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('migration-stream-build-');
const CONVERSATION = conversationIdSchema.parse('00000000-0000-4000-8000-000000000001');

/**
 * The story's entries as the stream holds them, every line the next `seq`: with two lines of the
 * kinds the migration skips after each entry at an index of `after`, and the entries that follow
 * numbered past them. The stream is as the writer would have written it.
 */
function linesOf(params: {
  entries: readonly LegacyStreamEntry[];
  after: readonly number[];
}): unknown[] {
  let seq = 0;

  return params.entries.flatMap((entry, index) => {
    const base = { at: entry.at, sessionId: entry.sessionId, kind: 'event' };
    const line = { ...entry, seq: seq++ };

    if (!params.after.includes(index)) return [line];

    const retired = { ...base, seq: seq++, event: { seq: 0, type: 'retired_event', note: 'x' } };
    const notice = {
      ...base,
      seq: seq++,
      event: { seq: 0, type: 'harness_notice', notice: { kind: 'old-notice' } },
    };

    return [line, retired, notice];
  });
}

/** The channels without their write order, which follows the stream's `seq` and so the lines skipped. */
const unstamped = (read: ReadonlyMap<string, readonly Record<string, unknown>[]>) =>
  [...read].map(([channel, entries]) => [
    channel,
    entries.map(({ order: _order, ...entry }) => entry),
  ]);

async function storeOf(params: { name: string; lines: readonly unknown[] }) {
  const workspace = path.join(temp.path(), params.name);
  const folder = path.join(workspace, 'conversations', CONVERSATION);

  await mkdir(folder, { recursive: true });
  await writeFile(
    path.join(folder, 'stream.jsonl'),
    `${params.lines.map((line) => JSON.stringify(line)).join('\n')}\n`,
  );

  return new FileConversationStore({ folder: workspace, onProblem: () => undefined });
}

async function channelsOf(params: { store: FileConversationStore; skipped: SkippedEntryTally }) {
  const { entries, history } = story();
  const sources = sourcesOf({ entries, history });

  return builtChannels({
    ...sources,
    stream: () =>
      params.store.streamForMigration({
        id: CONVERSATION,
        onSkipped: (label) => params.skipped.note(label),
      }),
    skippedEntries: () => params.skipped.total,
    skippedByType: () => params.skipped.counts(),
  });
}

describe('the channels built through the migration reader of the file store', () => {
  it('are the same with retired entries between the updates of two sessions as without them', async () => {
    const { entries } = story();
    const plain = linesOf({ entries, after: [] });
    // After the main session starts, the sub-agent starts, the sub-agent ends and the main goes idle.
    const withRetired = linesOf({ entries, after: [0, 3, 6, 13] });
    const clean = new SkippedEntryTally();
    const noisy = new SkippedEntryTally();
    const without = await channelsOf({
      store: await storeOf({ name: 'clean', lines: plain }),
      skipped: clean,
    });
    const through = await channelsOf({
      store: await storeOf({ name: 'noisy', lines: withRetired }),
      skipped: noisy,
    });

    expect(unstamped(through.read)).toEqual(unstamped(without.read));
    expect(without.read.size).toBeGreaterThan(2);
    expect(without.set.report().problems).toEqual([]);
    expect(without.set.report().skippedByType).toEqual({});
    expect(through.set.report().ok).toBe(true);
    expect(through.set.report().problems).toEqual([{ kind: 'skipped_entries', count: 8 }]);
    expect(through.set.report().skippedByType).toEqual({ retired_event: 4, harness_notice: 4 });
  });
});
