import { describe, expect, it } from 'vitest';
import {
  describeMigrationCounts,
  describeMigrationResult,
  emptyMigrationCounts,
  migrationExitCode,
  withMigrationResult,
} from '../migrate.utils.js';
import type { RunMigrationResult } from '../workbook.types.js';
import { channelLogLine, parseCommand } from '../workbook.utils.js';

function tallied(results: RunMigrationResult[]) {
  return results.reduce(
    (counts, result) => withMigrationResult({ counts, result }),
    emptyMigrationCounts(),
  );
}

describe('the counts of a migration', () => {
  it('count what was converted, skipped and failed, and the failures by reason', () => {
    const counts = tallied([
      { outcome: 'converted', entries: 4 },
      { outcome: 'skipped', reason: 'has_channels' },
      { outcome: 'failed', reason: 'stream_unreadable' },
      { outcome: 'failed', reason: 'stream_unreadable' },
      { outcome: 'failed', reason: 'messages_missing' },
    ]);

    expect(counts).toEqual({
      converted: 1,
      skipped: 1,
      failed: 3,
      failedByReason: { stream_unreadable: 2, messages_missing: 1 },
    });
    expect(describeMigrationCounts(counts)).toBe(
      'converted 1, skipped 1, failed 3\nfailed by reason: stream_unreadable 2, messages_missing 1',
    );
  });

  it('end with a failing exit code only when a run failed', () => {
    expect(migrationExitCode(tallied([{ outcome: 'skipped', reason: 'no_stream' }]))).toBe(0);
    expect(migrationExitCode(tallied([{ outcome: 'failed', reason: 'unknown_run' }]))).toBe(1);
    expect(migrationExitCode(emptyMigrationCounts())).toBe(0);
  });

  it('say nothing of failures when there are none', () => {
    expect(describeMigrationCounts(tallied([{ outcome: 'converted', entries: 1 }]))).toBe(
      'converted 1, skipped 0, failed 0',
    );
  });

  it('tell each run with its label and nothing else', () => {
    expect(
      describeMigrationResult({ run: '0001-a', result: { outcome: 'converted', entries: 3 } }),
    ).toBe('✓ 0001-a: converted to channels.jsonl (3 entries)');
    expect(
      describeMigrationResult({
        run: '0001-a',
        result: { outcome: 'skipped', reason: 'no_stream' },
      }),
    ).toBe('· 0001-a: skipped (no_stream)');
    expect(
      describeMigrationResult({
        run: '0001-a',
        result: { outcome: 'failed', reason: 'incomplete' },
      }),
    ).toBe('✗ 0001-a: failed (incomplete)');
  });
});

describe('a line of channels.jsonl', () => {
  it('is the entry as JSON, its keys in the order they have, and one newline', () => {
    const entry = { channel: 'a1', cursor: 'e4', at: 7, type: 'item', note: { b: 1, a: [2] } };

    expect(channelLogLine(entry)).toBe(
      '{"channel":"a1","cursor":"e4","at":7,"type":"item","note":{"b":1,"a":[2]}}\n',
    );
    expect(channelLogLine(entry)).toBe(`${JSON.stringify(entry)}\n`);
  });
});

describe('the migrate command line', () => {
  it('takes no run, or the runs named', () => {
    expect(parseCommand(['migrate'])).toEqual({ name: 'migrate', runs: [] });
    expect(parseCommand(['migrate', '0003', '0007-x'])).toEqual({
      name: 'migrate',
      runs: ['0003', '0007-x'],
    });
  });
});
