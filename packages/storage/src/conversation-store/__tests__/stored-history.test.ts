import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { collect } from '../../testing/collect.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../conversation-store.service.js';

// A history written by an earlier version holds notices whose task snapshot names no kind. It is
// read as the current shape, so the model still gets the notice; everything else stays strict.

const temp = useTempFolder('stored-history-');
const CONVERSATION = conversationIdSchema.parse('00000000-0000-4000-8000-000000000002');
const AGENT = sessionIdSchema.parse('2f8a6b14-9c3d-4e51-a7b0-6d1e4c8f2a95');

const CONTEXT = { reason: 'waiting', startedAt: 10, durationMs: 10, userMessagesSinceStart: 0 };
const OLD_TASK = {
  id: 'task-7',
  command: 'make old-build',
  description: 'Build the project',
  status: 'completed',
  startedAt: 10,
  endedAt: 20,
  exitCode: 0,
  output: 'built the old way',
};
const FINISHED = { kind: 'task-finished', task: OLD_TASK, context: CONTEXT };
const GROUP = { kind: 'tasks-finished', reason: 'waiting', notices: [FINISHED], context: CONTEXT };
const USER: HistoryMessage = { role: 'user', content: 'build it', at: 5 };
const notice = (body: unknown, at: number) => ({ role: 'notice', notice: body, at });

function conversationFolder(): string {
  return path.join(temp.path(), 'workspace', 'conversations', CONVERSATION);
}

function jsonlOf(entries: readonly unknown[]): string {
  return entries.map((entry, seq) => `${JSON.stringify({ seq, entry })}\n`).join('');
}

/** A store over a conversation whose main history and the history of one sub-agent are `files`. */
async function storeWith(files: { main?: string; agent?: string }) {
  await mkdir(path.join(conversationFolder(), 'agents'), { recursive: true });

  if (files.main !== undefined) {
    await writeFile(path.join(conversationFolder(), 'history.jsonl'), files.main);
  }

  if (files.agent !== undefined) {
    await writeFile(
      path.join(conversationFolder(), 'agents', `${AGENT}.history.jsonl`),
      files.agent,
    );
  }

  return new FileConversationStore({
    folder: path.join(temp.path(), 'workspace'),
    onProblem: () => undefined,
  });
}

const entriesOf = async (log: ReturnType<FileConversationStore['history']>) =>
  (await collect(log.read())).map((record) => record.entry);

const withKind = (body: object) => ({ ...body, task: { ...OLD_TASK, kind: 'task' } });

describe('a history with a notice written before a task snapshot had a kind', () => {
  const main = jsonlOf([USER, notice(FINISHED, 6), notice(GROUP, 7)]);

  it('reads whole, the snapshots read as tasks, in the order the file has them', async () => {
    const store = await storeWith({ main });
    const records = await collect(store.history({ id: CONVERSATION }).read());

    expect(records.map((record) => record.seq)).toEqual([0, 1, 2]);
    expect(records.map((record) => record.entry)).toEqual([
      USER,
      notice(withKind(FINISHED), 6),
      notice({ ...GROUP, notices: [withKind(FINISHED)] }, 7),
    ]);
  });

  it('reads whole from a sub-agent history too', async () => {
    const store = await storeWith({ agent: jsonlOf([USER, notice(FINISHED, 6)]) });

    expect(await entriesOf(store.history({ id: CONVERSATION, session: AGENT }))).toEqual([
      USER,
      notice(withKind(FINISHED), 6),
    ]);
  });

  it('is counted from the file as it is, so a history goes on after its old notices', async () => {
    const store = await storeWith({ main });

    await store.history({ id: CONVERSATION }).append([{ seq: 3, entry: USER }]);

    expect(await entriesOf(store.history({ id: CONVERSATION }))).toHaveLength(4);
  });

  it('is left in the old shape on disk: reading rewrites nothing', async () => {
    const store = await storeWith({ main });

    await collect(store.history({ id: CONVERSATION }).read());

    expect(await readFile(path.join(conversationFolder(), 'history.jsonl'), 'utf8')).toBe(main);
  });

  it('keeps the kind a snapshot has', async () => {
    const service = { ...FINISHED, task: { ...OLD_TASK, kind: 'service' } };
    const store = await storeWith({ main: jsonlOf([notice(service, 6)]) });

    expect(await entriesOf(store.history({ id: CONVERSATION }))).toEqual([notice(service, 6)]);
  });
});

describe('a history entry that is not an old shape', () => {
  /** What reading the main history throws, or undefined when it reads. */
  async function failureOf(main: string): Promise<unknown> {
    const store = await storeWith({ main });

    return collect(store.history({ id: CONVERSATION }).read()).then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );
  }

  it.each([
    ['a task kind that is not one', notice({ ...FINISHED, task: { ...OLD_TASK, kind: 'job' } }, 6)],
    ['a snapshot with no id', notice({ ...FINISHED, task: { ...OLD_TASK, id: undefined } }, 6)],
    ['a notice with no snapshot', notice({ kind: 'task-finished', context: CONTEXT }, 6)],
    ['a notice of a kind nobody knows', notice({ kind: 'unknown-notice' }, 6)],
    ['a user message with no text', { role: 'user', content: 12, at: 5 }],
  ])('is still refused: %s', async (_name, entry) => {
    expect(await failureOf(jsonlOf([entry]))).toMatchObject({ name: 'StoreError' });
  });

  it('is refused without showing what it holds', async () => {
    const failure = await failureOf(
      jsonlOf([{ role: 'user', content: 12, note: 'PRIVATE-TEXT', at: 5 }]),
    );

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(inspect(failure, { depth: 8 })).not.toContain('PRIVATE-TEXT');
  });

  it('is refused when it sits beside an old notice that would read', async () => {
    const bad = { role: 'user', content: 12, at: 5 };

    expect(await failureOf(jsonlOf([notice(FINISHED, 6), bad]))).toMatchObject({
      name: 'StoreError',
    });
  });
});
