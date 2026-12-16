import { describe, expect, it } from 'vitest';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { SkippedEntryTally } from '../../../migration/pre-channel/pre-channel-skipped.service.js';
import { builtChannels } from '../../../testing/pre-channel-set.fake.js';
import { sourcesOf, story } from '../../../testing/pre-channel-story.fake.js';
import { textFilesOf } from '../../../testing/text-files.fake.js';
import { migrationStreamEntries } from '../stream-form-lines.helper.js';
import type { LegacyStreamEntry } from '../stream-form.types.js';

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

const filesOf = (lines: readonly unknown[]): ConversationFiles =>
  textFilesOf({
    files: { 'stream.jsonl': `${lines.map((line) => JSON.stringify(line)).join('\n')}\n` },
  });

async function channelsOf(params: { files: ConversationFiles; skipped: SkippedEntryTally }) {
  const { entries, history } = story();
  const sources = sourcesOf({ entries, history });

  return builtChannels({
    ...sources,
    stream: () =>
      migrationStreamEntries({
        files: params.files,
        onSkipped: (label) => params.skipped.note(label),
      }),
    skippedEntries: () => params.skipped.total,
    skippedByType: () => params.skipped.counts(),
  });
}

describe('the channels built through the migration reader of the stream to channels step', () => {
  it('are the same with retired entries between the updates of two sessions as without them', async () => {
    const { entries } = story();
    const plain = linesOf({ entries, after: [] });
    // After the main session starts, the sub-agent starts, the sub-agent ends and the main goes idle.
    const withRetired = linesOf({ entries, after: [0, 3, 6, 13] });
    const without = await channelsOf({ files: filesOf(plain), skipped: new SkippedEntryTally() });
    const through = await channelsOf({
      files: filesOf(withRetired),
      skipped: new SkippedEntryTally(),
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
