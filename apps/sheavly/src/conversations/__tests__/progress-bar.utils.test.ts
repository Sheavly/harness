import { describe, expect, it } from 'vitest';
import { listedConversation } from '../../testing/conversations-world.fake.js';
import { barLine, finalLine, placeLabel, plainLine, summaryText } from '../migrate-lines.utils.js';
import { SPINNER_FRAMES } from '../migrate.constants.js';
import type { MigrationTally, MigrationUnderway } from '../migrate.types.js';
import { formatElapsed, percentOf, progressBar, spinnerFrame } from '../progress-bar.utils.js';

const ID = '3f9a2c1e-0000-4000-8000-000000000000';
const place = { index: 12, count: 40, id: listedConversation({ id: ID }).id };
const label = placeLabel(place);

function underway(done: number, total?: number): MigrationUnderway {
  return total === undefined
    ? { state: 'running', phase: 'planning', done }
    : { state: 'running', phase: 'writing', done, total };
}

describe('progressBar', () => {
  it.each([
    [0, 13, '░░░░░░░░░░░░░░░░░░░░', 0],
    [7, 13, '██████████░░░░░░░░░░', 53],
    [13, 13, '████████████████████', 100],
  ])('draws %i of %i as a bar of %i%%', (done, total, bar, percent) => {
    expect(progressBar({ done, total, width: 20 })).toBe(bar);
    expect(percentOf({ done, total })).toBe(percent);
  });

  it('is empty, and 0%, for a total of 0 or less, and never divides by it', () => {
    expect(progressBar({ done: 3, total: 0, width: 10 })).toBe('░░░░░░░░░░');
    expect(percentOf({ done: 3, total: 0 })).toBe(0);
    expect(percentOf({ done: 3, total: -1 })).toBe(0);
  });

  it('clamps a done past the total to 100% and a negative one to 0%', () => {
    expect(percentOf({ done: 20, total: 13 })).toBe(100);
    expect(progressBar({ done: 20, total: 13, width: 5 })).toBe('█████');
    expect(percentOf({ done: -4, total: 13 })).toBe(0);
  });

  it('is as wide as asked, whatever the percent, and full only when the work is', () => {
    for (const width of [1, 7, 20, 30]) {
      expect(progressBar({ done: 12, total: 13, width })).toHaveLength(width);
    }

    expect(progressBar({ done: 12, total: 13, width: 20 })).toContain('░');
  });
});

describe('spinnerFrame and formatElapsed', () => {
  it('turns through its frames and starts over', () => {
    expect(spinnerFrame(0)).toBe(SPINNER_FRAMES[0]);
    expect(spinnerFrame(SPINNER_FRAMES.length)).toBe(SPINNER_FRAMES[0]);
    expect(new Set(SPINNER_FRAMES.map((_frame, tick) => spinnerFrame(tick))).size).toBe(
      SPINNER_FRAMES.length,
    );
  });

  it('writes whole seconds, then minutes and padded seconds', () => {
    expect(formatElapsed(-5)).toBe('0s');
    expect(formatElapsed(38_900)).toBe('38s');
    expect(formatElapsed(125_000)).toBe('2m05s');
  });
});

describe('the lines of a migration', () => {
  it('labels a conversation with its place in the run and its short id', () => {
    expect(label).toBe('[12/40] 3f9a2c1e');
  });

  it('draws the bar, the percent, the channels, the time and the overall percent', () => {
    expect(
      barLine({
        label,
        status: underway(7, 13),
        elapsedMs: 38_000,
        frame: 0,
        columns: 100,
        overall: 27,
      }),
    ).toBe('[12/40] 3f9a2c1e  [██████████░░░░░░░░░░] 53%  7/13 channels · 38s · all 27%');
  });

  it('leaves out the overall percent for a run of one conversation', () => {
    expect(
      barLine({ label, status: underway(13, 13), elapsedMs: 1_000, frame: 0, columns: 100 }),
    ).toBe('[12/40] 3f9a2c1e  [████████████████████] 100%  13/13 channels · 1s');
  });

  it('shows a spinner that turns, and no bar, while the server is planning', () => {
    const first = barLine({
      label,
      status: underway(0),
      elapsedMs: 12_000,
      frame: 0,
      columns: 100,
    });
    const next = barLine({ label, status: underway(0), elapsedMs: 12_000, frame: 1, columns: 100 });

    expect(first).toBe('[12/40] 3f9a2c1e  ⠋ planning…  12s');
    expect(next).toBe('[12/40] 3f9a2c1e  ⠙ planning…  12s');
    expect(first).not.toContain('%');
  });

  it('keeps a line under 100 columns even at the widest', () => {
    const widest = barLine({
      label: placeLabel({ ...place, index: 2_600, count: 2_700 }),
      status: underway(999, 1_000),
      elapsedMs: 3_599_000,
      frame: 0,
      columns: 100,
      overall: 100,
    });

    expect(widest.length).toBeLessThan(100);
    expect(widest).toContain('all 100%');
  });

  describe('on a narrow terminal', () => {
    const widest = (columns: number, total?: number) =>
      barLine({
        label: placeLabel({ ...place, index: 2_600, count: 2_700 }),
        status: underway(530, total),
        elapsedMs: 3_599_000,
        frame: 0,
        columns,
        overall: 99,
      });
    const bar = (line: string) => line.match(/[█░]/g)?.length ?? 0;

    it.each([120, 80, 60, 40, 20])(
      'never draws past the column before the last, at %i',
      (columns) => {
        expect(widest(columns, 1_000).length).toBeLessThanOrEqual(columns - 1);
        expect(widest(columns).length).toBeLessThanOrEqual(columns - 1);
      },
    );

    it.each([120, 80, 60, 40, 20])('still shows the percent at %i columns', (columns) => {
      expect(widest(columns, 1_000)).toContain('53%');
    });

    it('draws everything at 120 columns, and drops the extras one by one as it narrows', () => {
      const wide = widest(120, 1_000);
      const eighty = widest(80, 1_000);
      const sixty = widest(60, 1_000);
      const forty = widest(40, 1_000);

      expect([wide, eighty, sixty, forty].map(bar)).toEqual([20, 20, 12, 11]);
      expect(wide).toContain('all 99%');
      expect(eighty).not.toContain('all');
      expect(eighty).toContain('59m59s');
      expect(sixty).not.toContain('59m59s');
      expect(sixty).toContain('530/1000 channels');
      expect(forty).not.toContain('channels');
    });

    it('keeps the percent, with the label cut, when not even a bar fits', () => {
      expect(widest(20, 1_000)).toBe('[2600/2700] 3f  53%');
    });

    it('shortens the planning line the same way', () => {
      expect(widest(120)).toContain('all 99%');
      expect(widest(50)).not.toContain('all');
      expect(widest(30)).not.toContain('59m59s');
    });
  });

  it('writes the plain progress line and the last line without a bar', () => {
    expect(plainLine({ label, status: underway(7, 13), elapsedMs: 38_000 })).toBe(
      '[12/40] 3f9a2c1e 53% 7/13 channels · 38s',
    );
    expect(plainLine({ label, status: underway(0), elapsedMs: 30_000 })).toBe(
      '[12/40] 3f9a2c1e planning… 30s',
    );
    expect(finalLine({ label, text: 'migrated', elapsedMs: 38_000 })).toBe(
      '[12/40] 3f9a2c1e migrated · 38s',
    );
  });
});

describe('summaryText', () => {
  const none: MigrationTally = {
    migrated: 0,
    hadChannels: 0,
    nothingToMigrate: 0,
    live: 0,
    failed: [],
    interrupted: false,
  };
  const failed = (reason: string) => ({ id: listedConversation({ id: ID }).id, reason });

  it('counts each outcome, with thousands separators and the reasons of the failures', () => {
    const tally: MigrationTally = {
      ...none,
      migrated: 12,
      hadChannels: 2600,
      nothingToMigrate: 20,
      live: 1,
      failed: [failed('incomplete'), failed('quota')],
    };

    expect(summaryText({ tally, count: 1 })).toBe(
      'Migrated 12, already had channels 2,600, nothing to migrate 20, skipped live 1, failed 2 (reasons: incomplete ×1, quota ×1)\n',
    );
  });

  it('names the reasons of failures, the most frequent first, written as data', () => {
    const tally = {
      ...none,
      failed: [failed('a'), failed('b'), failed('b'), failed('x\u001b[2J')],
    };

    expect(summaryText({ tally, count: 1 })).toContain('(reasons: b ×2, a ×1, x\\u001b[2J ×1)');
  });

  it('adds how many of the conversations were processed for a run of several, and says if interrupted', () => {
    const tally = { ...none, migrated: 3, interrupted: true };

    expect(summaryText({ tally, count: 4 })).toBe(
      'Migrated 3, already had channels 0, nothing to migrate 0, skipped live 0, failed 0, interrupted\nProcessed 3 of 4 conversations (75%)\n',
    );
  });
});
