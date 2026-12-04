import { describe, expect, it } from 'vitest';
import { listedConversation } from '../../testing/conversations-world.fake.js';
import { manualMigration } from '../../testing/migration-deps.fake.js';
import { MigrationProgress } from '../migrate-progress.service.js';
import { SHOW_AFTER_MS } from '../migrate.constants.js';
import type { ReportedMigration } from '../migrate.types.js';

const id = listedConversation({ id: '3f9a2c1e-0000-4000-8000-000000000000' }).id;

/** A progress of conversation 12 of `count`, with what it wrote and the clock and timer behind it. */
function progressOn(params: { terminal: boolean; count?: number }) {
  const world = manualMigration({ terminal: params.terminal });
  const written: string[] = [];
  const count = params.count ?? 40;
  const progress = new MigrationProgress({
    place: { index: 12, count, id },
    finishedBefore: 11,
    write: (text) => written.push(text),
    environment: world.migration,
  });

  return { progress, world, written };
}

const writing = (done: number, total = 100): ReportedMigration => ({
  state: 'running',
  phase: 'writing',
  done,
  total,
});
const planning: ReportedMigration = { state: 'running', phase: 'planning', done: 0 };

describe('MigrationProgress on a terminal', () => {
  it('draws nothing until the server reports work running', () => {
    const { progress, world, written } = progressOn({ terminal: true });

    progress.update({ state: 'idle' });
    progress.finish(undefined);

    expect(written).toEqual([]);
    expect(world.running()).toBe(0);
  });

  it('shows nothing for a status that runs only a moment, as a conversation that needs no work reports', () => {
    const { progress, world, written } = progressOn({ terminal: true });

    world.advance(SHOW_AFTER_MS - 1);
    progress.update(planning);
    progress.finish(undefined);

    expect(written).toEqual([]);
    expect(world.running()).toBe(0);
  });

  it('redraws one line in place from the latest status, with the spinner turning between answers', () => {
    const { progress, world, written } = progressOn({ terminal: true });

    world.advance(SHOW_AFTER_MS);
    progress.update(planning);
    world.advance(250);
    world.tick();
    world.advance(250);
    world.tick();

    expect(written).toHaveLength(3);
    expect(written.every((frame) => frame.startsWith('\r\u001b[K[12/40] 3f9a2c1e  '))).toBe(true);
    expect(written[0]).toContain('⠋ planning…  1s');
    expect(written[1]).toContain('⠙ planning…  1s');
    expect(written[2]).toContain('⠹ planning…  2s');

    progress.update(writing(53));
    world.advance(38_000);
    world.tick();

    expect(written.at(-1)).toBe(
      '\r\u001b[K[12/40] 3f9a2c1e  [██████████░░░░░░░░░░] 53%  53/100 channels · 40s · all 27%',
    );
  });

  it('clears the line and writes the last line when the conversation did work', () => {
    const { progress, world, written } = progressOn({ terminal: true });

    world.advance(SHOW_AFTER_MS);
    progress.update(writing(100));
    world.advance(38_000);
    progress.finish('migrated');

    expect(written.slice(-2)).toEqual(['\r\u001b[K', '[12/40] 3f9a2c1e migrated · 39s\n']);
    expect(world.running()).toBe(0);
  });

  it('clears the line and says nothing for a conversation that was only counted', () => {
    const { progress, world, written } = progressOn({ terminal: true });

    world.advance(SHOW_AFTER_MS);
    progress.update(writing(1));
    progress.finish(undefined);

    expect(written.at(-1)).toBe('\r\u001b[K');
    expect(written.join('')).not.toContain('\n');
  });

  it('leaves out the overall percent for a run of one conversation', () => {
    const { progress, world, written } = progressOn({ terminal: true, count: 1 });

    world.advance(SHOW_AFTER_MS);
    progress.update(writing(5));

    expect(written[0]).not.toContain('all');
  });
});

describe('MigrationProgress without a terminal', () => {
  it('never redraws: a start line, then a line at each 10% step, then the last line', () => {
    const { progress, world, written } = progressOn({ terminal: false });

    progress.update({ state: 'idle' });
    world.advance(SHOW_AFTER_MS);
    progress.update(writing(1));
    expect(world.running()).toBe(0);

    for (const done of [2, 9, 10, 11, 19, 20, 20, 35, 100]) {
      world.advance(1_000);
      progress.update(writing(done));
    }

    progress.finish('migrated');

    expect(written).toEqual([
      '[12/40] 3f9a2c1e migrating…\n',
      '[12/40] 3f9a2c1e 10% 10/100 channels · 4s\n',
      '[12/40] 3f9a2c1e 20% 20/100 channels · 7s\n',
      '[12/40] 3f9a2c1e 35% 35/100 channels · 9s\n',
      '[12/40] 3f9a2c1e 100% 100/100 channels · 10s\n',
      '[12/40] 3f9a2c1e migrated · 10s\n',
    ]);
  });

  it('writes a line at most every 30 seconds while there is no total', () => {
    const { progress, world, written } = progressOn({ terminal: false });

    world.advance(SHOW_AFTER_MS);
    progress.update(planning);

    for (let second = 0; second < 70; second += 5) {
      world.advance(5_000);
      progress.update(planning);
    }

    expect(written).toEqual([
      '[12/40] 3f9a2c1e migrating…\n',
      '[12/40] 3f9a2c1e planning… 31s\n',
      '[12/40] 3f9a2c1e planning… 1m01s\n',
    ]);
  });

  it('writes nothing for a status that runs only a moment', () => {
    const { progress, world, written } = progressOn({ terminal: false });

    world.advance(SHOW_AFTER_MS - 1);
    progress.update(writing(50));
    progress.finish(undefined);

    expect(written).toEqual([]);
  });

  it('writes nothing for a conversation that was only counted, and the last line for one that failed', () => {
    const counted = progressOn({ terminal: false });
    const failed = progressOn({ terminal: false });

    counted.progress.update({ state: 'idle' });
    counted.progress.finish(undefined);
    failed.world.advance(2_000);
    failed.progress.finish('failed (incomplete)');

    expect(counted.written).toEqual([]);
    expect(failed.written).toEqual(['[12/40] 3f9a2c1e failed (incomplete) · 2s\n']);
  });
});
