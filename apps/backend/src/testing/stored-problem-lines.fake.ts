import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, vi } from 'vitest';
import { z } from 'zod';

const loggedSchema = z.looseObject({
  event: z.string(),
  level: z.string(),
  conversationId: z.string(),
  code: z.string().optional(),
  channels: z.string().optional(),
  sessionId: z.string().optional(),
  count: z.number().optional(),
});

/**
 * Test-only: the lines of the `log.jsonl` in the conversation's `folder` that carry the event of a
 * stored-channels problem, once the sink has written `count` of them, with the whole text of the log.
 */
export async function storedProblemLines(params: { folder: string; count: number }) {
  return vi.waitFor(async () => {
    const text = await readFile(path.join(params.folder, 'log.jsonl'), 'utf8');
    const lines = text
      .trim()
      .split('\n')
      .map((line) => loggedSchema.parse(JSON.parse(line)))
      .filter((line) => line.event === 'conversation.stored_channels_problem');

    expect(lines).toHaveLength(params.count);

    return { lines, text };
  });
}
