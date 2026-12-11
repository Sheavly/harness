import { writeFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { openFormatWorld, refusalOf } from '../../testing/format-world.fake.js';
import { GatedRunner, ObservedRunner, RecordingStore } from '../../testing/ordered-store.fake.js';
import { testSteps } from '../../testing/format-steps.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { MAX_REMEMBERED_REFUSALS } from '../format-chain.constants.js';
import type { FormatRunner } from '../format-runner.service.js';
import { RefusalMemory } from '../refusal-memory.service.js';
import { UpgradingConversationStore } from '../upgrading-store.service.js';

const temp = useTempFolder('upgrading-order-');

const recordAt = (seq: number) => ({ seq, entry: { role: 'user' as const, content: 'x' } });

/** A recording raw store over the world's folder, and a decorated store over it with the runner `make` builds. */
async function recordingWorld<TRunner extends FormatRunner>(
  make: (init: ConstructorParameters<typeof FormatRunner>[0]) => TRunner,
) {
  const world = await openFormatWorld({ root: temp.path(), steps: [] });
  const raw = new RecordingStore({ folder: temp.path(), onProblem: () => undefined });
  // With no steps and no rules a conversation with no version file reads as the latest version,
  // whatever its index holds: the shipped detector would read the seeded index as version 3.
  const runner = make({
    store: raw,
    conversations: world.conversations,
    steps: [],
    rules: [],
  });
  const upgrading = new UpgradingConversationStore({ store: raw, runner });

  return { world, raw, runner, upgrading };
}

describe('appends to one conversation that is not current yet', () => {
  it.each(Array.from({ length: 24 }, (_, hops) => [hops]))(
    'reach the raw store in the order they were made, the second made %i ticks after it became current',
    async (hops) => {
      const { world, raw, runner, upgrading } = await recordingWorld(
        (init) => new GatedRunner(init),
      );
      const first = upgrading.history({ id: world.id }).append([recordAt(0)]);

      runner.release();

      for (let tick = 0; tick < hops; tick += 1) await Promise.resolve();

      const second = upgrading.history({ id: world.id }).append([recordAt(1)]);

      await Promise.all([first, second]);

      expect(raw.order).toEqual([0, 1]);
    },
  );
});

describe('a conversation that is current', () => {
  it('costs no read at later calls: only the first call looks at the version file', async () => {
    const { world, runner, upgrading } = await recordingWorld((init) => new ObservedRunner(init));

    await upgrading.channels(world.id);
    await upgrading.shell(world.id).load();
    await upgrading.history({ id: world.id }).append([recordAt(0)]);
    await upgrading.queue(world.id).load();
    await upgrading.rename({ id: world.id, title: 'Again' });

    expect(runner.calls).toBe(1);
  });
});

describe('deleting a conversation that is current', () => {
  it('keeps it current until the raw delete is done, so a call meanwhile starts no upgrade', async () => {
    const { world, raw, runner, upgrading } = await recordingWorld(
      (init) => new ObservedRunner(init),
    );

    await upgrading.channels(world.id);

    const release = raw.holdDelete();
    const removal = upgrading.delete(world.id);

    await raw.deleteReached.promise;
    await upgrading.channels(world.id);

    expect(runner.calls).toBe(1);

    release();
    await removal;

    await upgrading.channels(world.id);

    expect(runner.calls).toBe(2);
  });
});

describe('a conversation that is refused again and again', () => {
  it('is told once for a reason, however often it is asked for, and again for another reason', async () => {
    const world = await openFormatWorld({ root: temp.path(), steps: testSteps() });

    await writeFile(world.formatFile, '{"version":9}');

    for (let call = 0; call < 100; call += 1) {
      expect((await refusalOf(world.upgrading.channels(world.id))).format).toBe('newer_version');
    }

    expect(world.events).toEqual([{ kind: 'refused', id: world.id, reason: 'newer_version' }]);

    await writeFile(world.formatFile, 'garbage');

    for (let call = 0; call < 100; call += 1) {
      await refusalOf(world.upgrading.channels(world.id));
    }

    expect(world.events.map((event) => event.kind === 'refused' && event.reason)).toEqual([
      'newer_version',
      'unreadable_version_file',
    ]);
  });
});

describe('what is remembered of refusals', () => {
  const idOf = (index: number) =>
    conversationIdSchema.parse(`00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`);

  it('tells each reason of a conversation once, and again after it is forgotten', () => {
    const memory = new RefusalMemory();
    const id = idOf(1);

    expect(memory.isFirst({ id, reason: 'newer_version' })).toBe(true);
    expect(memory.isFirst({ id, reason: 'newer_version' })).toBe(false);
    expect(memory.isFirst({ id, reason: 'upgrade_failed' })).toBe(true);

    memory.forget(id);

    expect(memory.isFirst({ id, reason: 'newer_version' })).toBe(true);
  });

  it('keeps at most a fixed number of conversations, forgetting the oldest first', () => {
    const memory = new RefusalMemory();

    for (let index = 0; index <= MAX_REMEMBERED_REFUSALS; index += 1) {
      memory.isFirst({ id: idOf(index), reason: 'newer_version' });
    }

    expect(memory.isFirst({ id: idOf(0), reason: 'newer_version' })).toBe(true);
    expect(memory.isFirst({ id: idOf(MAX_REMEMBERED_REFUSALS), reason: 'newer_version' })).toBe(
      false,
    );
  });
});
