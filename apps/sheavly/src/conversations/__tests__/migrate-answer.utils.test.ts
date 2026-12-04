import { describe, expect, it } from 'vitest';
import { listedConversation } from '../../testing/conversations-world.fake.js';
import { resultOf } from '../migrate-answer.utils.js';
import { lastWord } from '../migrate-lines.utils.js';
import { tallyOf } from '../migrate-tally.utils.js';

const { id } = listedConversation({ id: '3f9a2c1e-0000-4000-8000-000000000000' });

describe('a migration that finished while the call timed out', () => {
  const found = resultOf({ id, answer: { outcome: 'migrated', afterTimeout: true } });

  it('is a migrated result that keeps its flag, and a plain one does not have it', () => {
    expect(found).toEqual({ id, kind: 'migrated', afterTimeout: true });
    expect(resultOf({ id, answer: { outcome: 'migrated' } })).toEqual({ id, kind: 'migrated' });
  });

  it('is counted as migrated, not as one that already had channels', () => {
    expect(tallyOf({ results: [found], interrupted: false })).toMatchObject({
      migrated: 1,
      hadChannels: 0,
    });
  });

  it('says in its last line that it finished while waiting', () => {
    expect(lastWord(found)).toBe('migrated (finished while waiting)');
    expect(lastWord({ id, kind: 'migrated' })).toBe('migrated');
  });
});

describe('lastWord', () => {
  it('writes a failure reason from the server as escaped, short text', () => {
    expect(lastWord({ id, kind: 'failed', reason: 'bad\u001b[2J' })).toBe('failed (bad\\u001b[2J)');
    expect(lastWord({ id, kind: 'failed', reason: 'x'.repeat(100) })).toBe(
      `failed (${'x'.repeat(39)}…)`,
    );
  });

  it('says nothing of a conversation that only needed a look', () => {
    expect(lastWord({ id, kind: 'has_channels' })).toBeUndefined();
  });
});
