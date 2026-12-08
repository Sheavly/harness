import { describe, expect, it } from 'vitest';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { FailedUpgradeMemory } from '../failed-upgrade-memory.service.js';
import {
  FAILED_UPGRADE_MEMORY_MS,
  MAX_REMEMBERED_FAILED_UPGRADES,
} from '../format-chain.constants.js';

const clock = useFixedClock();
const idOf = (index: number) =>
  conversationIdSchema.parse(`00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`);
const failure = () =>
  new ConversationFormatError({ format: 'upgrade_failed', message: 'it could not be upgraded' });

describe('the memory of failed upgrades', () => {
  it('recalls a failure only for the evidence it was found in', () => {
    const memory = new FailedUpgradeMemory();
    const error = failure();

    memory.remember({ id: idOf(1), evidence: 'a', error });

    expect(memory.recall({ id: idOf(1), evidence: 'a' })).toBe(error);
    expect(memory.recall({ id: idOf(1), evidence: 'b' })).toBeUndefined();
    expect(memory.recall({ id: idOf(1), evidence: 'a' })).toBeUndefined();
  });

  it('forgets a conversation when told to', () => {
    const memory = new FailedUpgradeMemory();

    memory.remember({ id: idOf(1), evidence: 'a', error: failure() });
    memory.forget(idOf(1));

    expect(memory.recall({ id: idOf(1), evidence: 'a' })).toBeUndefined();
  });

  it('recalls nothing once its time is up', () => {
    const memory = new FailedUpgradeMemory();

    memory.remember({ id: idOf(1), evidence: 'a', error: failure() });
    clock.advance(FAILED_UPGRADE_MEMORY_MS);

    expect(memory.recall({ id: idOf(1), evidence: 'a' })).toBeUndefined();
  });

  it('keeps a bounded number of conversations, forgetting the oldest first', () => {
    const memory = new FailedUpgradeMemory();

    for (let index = 0; index <= MAX_REMEMBERED_FAILED_UPGRADES; index += 1) {
      memory.remember({ id: idOf(index), evidence: 'a', error: failure() });
    }

    expect(memory.recall({ id: idOf(0), evidence: 'a' })).toBeUndefined();
    expect(memory.recall({ id: idOf(1), evidence: 'a' })).toBeInstanceOf(ConversationFormatError);
    expect(
      memory.recall({ id: idOf(MAX_REMEMBERED_FAILED_UPGRADES), evidence: 'a' }),
    ).toBeInstanceOf(ConversationFormatError);
  });

  it('does not grow when one conversation fails again and again', () => {
    const memory = new FailedUpgradeMemory();

    for (let index = 0; index < 3; index += 1) {
      memory.remember({ id: idOf(1), evidence: String(index), error: failure() });
    }

    for (let index = 2; index <= MAX_REMEMBERED_FAILED_UPGRADES; index += 1) {
      memory.remember({ id: idOf(index), evidence: 'a', error: failure() });
    }

    expect(memory.recall({ id: idOf(1), evidence: '2' })).toBeInstanceOf(ConversationFormatError);
  });
});
