import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { collect } from '../../testing/collect.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('history-old-forms-');
const CONVERSATION = conversationIdSchema.parse('00000000-0000-4000-8000-000000000001');
const CALL = 'call_1';

/** A task snapshot as an older version wrote it: no `kind`, which the current schema requires. */
const OLD_TASK = {
  id: 'job-7',
  callId: CALL,
  command: 'make test',
  description: 'Run the checks',
  status: 'completed',
  startedAt: 5,
  endedAt: 9,
  exitCode: 0,
  output: 'passed',
};
const REJECTED_NOTICE = {
  role: 'notice',
  notice: {
    kind: 'task-finished',
    task: OLD_TASK,
    context: {
      callId: CALL,
      reason: 'wait',
      startedAt: 5,
      durationMs: 4,
      userMessagesSinceStart: 1,
    },
  },
  at: 33,
};
const ACCEPTED_NOTICE = {
  ...REJECTED_NOTICE,
  notice: { ...REJECTED_NOTICE.notice, task: { ...OLD_TASK, kind: 'task' } },
  at: 34,
};
const ASSISTANT = { role: 'assistant', content: 'done', toolCalls: [], at: 31 };
const USER = { role: 'user', content: 'start', at: 30 };

function jsonlOf(entries: readonly unknown[]): string {
  return entries.map((entry, seq) => `${JSON.stringify({ seq, entry })}\n`).join('');
}

/** The raw store over a conversation folder that holds the files `named`. */
async function storeWith(named: Record<string, string>) {
  const folder = path.join(temp.path(), 'workspace', 'conversations', CONVERSATION);

  await mkdir(folder, { recursive: true });

  for (const [name, text] of Object.entries(named)) await writeFile(path.join(folder, name), text);

  return new FileConversationStore({
    folder: path.join(temp.path(), 'workspace'),
    onProblem: () => undefined,
  });
}

describe('the history the model continues from, over files of the older forms', () => {
  it('is empty for a conversation that has only the oldest history.json, as before', async () => {
    const store = await storeWith({ 'history.json': JSON.stringify([USER, ASSISTANT]) });

    expect(await collect(store.history({ id: CONVERSATION }).read())).toEqual([]);
  });

  it('has the notice of the old shape read as the current one', async () => {
    const store = await storeWith({ 'history.jsonl': jsonlOf([USER, REJECTED_NOTICE]) });

    expect(await collect(store.history({ id: CONVERSATION }).read())).toEqual([
      { seq: 0, entry: USER },
      {
        seq: 1,
        entry: {
          ...REJECTED_NOTICE,
          notice: { ...REJECTED_NOTICE.notice, task: { ...OLD_TASK, kind: 'task' } },
        },
      },
    ]);
  });

  it('holds every record when one is a notice the schema accepts', async () => {
    const store = await storeWith({ 'history.jsonl': jsonlOf([ACCEPTED_NOTICE, USER, ASSISTANT]) });

    expect(await collect(store.history({ id: CONVERSATION }).read())).toHaveLength(3);
  });
});
