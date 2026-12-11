import { describe, expect, it } from 'vitest';
import { FormatWatch } from '@sheavly/host/conversations/format-watch.service';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { tellFormatWatch } from '../format-watch.helper.js';

const id: ConversationId = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000a1');

/** What a command that follows `id` heard while a call told `events`, and whether an upgrade finished. */
function heard(events: Parameters<typeof tellFormatWatch>[0]['event'][]) {
  const watch = new FormatWatch();
  const progress: { done: number; total?: number | undefined }[] = [];
  const following = watch.follow({ id, onProgress: (each) => progress.push(each) });

  for (const event of events) tellFormatWatch({ watch, event });

  return { progress, upgraded: following.stop() };
}

const upgraded = (from: number) =>
  ({ kind: 'upgraded', id, from, to: 5, steps: 5 - from, durationMs: 1 }) as const;
const progress = (from: number) =>
  ({ kind: 'progress', id, from, to: from + 1, done: 1, total: 2 }) as const;

describe('what the stored migration is told of an upgrade', () => {
  it.each([0, 1])(
    'is the steps and the end of one that began at version %i: it gave the channels or the tree',
    (from) => {
      expect(heard([progress(from), upgraded(from)])).toEqual({
        progress: [{ done: 1, total: 2 }],
        upgraded: true,
      });
    },
  );

  it.each([2, 3, 4])(
    'is nothing of the steps from version %i on: the item model step, the index effort step, the history notice shapes step and the version stamp of a conversation that had its channels',
    (from) => {
      expect(heard([progress(from), upgraded(from)])).toEqual({ progress: [], upgraded: false });
    },
  );

  it('is the steps up to version 2 of one that went on past it, and its end', () => {
    expect(
      heard([progress(0), progress(1), progress(2), progress(3), progress(4), upgraded(0)]),
    ).toEqual({
      progress: [
        { done: 1, total: 2 },
        { done: 1, total: 2 },
      ],
      upgraded: true,
    });
  });

  it('is nothing of a refusal', () => {
    expect(heard([{ kind: 'refused', id, reason: 'upgrade_failed' }])).toEqual({
      progress: [],
      upgraded: false,
    });
  });
});
