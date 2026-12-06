import { mkdir, symlink, truncate, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { collect } from '../../testing/collect.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { MAX_LEGACY_HISTORY_BYTES } from '../conversation-store.constants.js';
import { FileConversationStore } from '../conversation-store.service.js';

const temp = useTempFolder('legacy-history-');
const CONVERSATION = conversationIdSchema.parse('00000000-0000-4000-8000-000000000001');
const MESSAGE = '5a1f3c82-9d4e-4b17-8c60-2e7a9b1d4f33';
const CALL = 'call_1';

/** A history.json as the oldest version wrote it: a bare array, no seq, an id on some user messages. */
const MESSAGES = [
  { role: 'user', content: 'first', at: 10 },
  { role: 'assistant', content: 'one', toolCalls: [{ id: CALL, name: 'tool', input: {} }], at: 11 },
  { role: 'tool', toolCallId: CALL, content: 'out', isError: false, at: 12 },
  {
    role: 'notice',
    notice: {
      kind: 'task-finished',
      // The snapshot has no `kind`, as in that form: a notice is never read here, so it is not judged.
      task: { id: 't1', command: 'ls', description: 'List', status: 'completed', startedAt: 1 },
      context: { reason: 'wait', startedAt: 1, durationMs: 1, userMessagesSinceStart: 0 },
    },
    at: 13,
  },
  { role: 'user', content: 'second', id: MESSAGE, at: 20 },
  {
    role: 'user',
    content: 'third',
    id: '7c3e1a90-2b4d-4e6f-8a1c-3d5e7f9b0a12',
    parts: [{ type: 'text', text: 'third' }],
    at: 30,
  },
  { role: 'summary', summarized: 3, kept: 1, summarizer: 'model', sections: [], at: 31 },
];

function conversationFolder(): string {
  return path.join(temp.path(), 'workspace', 'conversations', CONVERSATION);
}

async function storeWith(files: Record<string, string>) {
  await mkdir(conversationFolder(), { recursive: true });

  for (const [name, text] of Object.entries(files)) {
    await writeFile(path.join(conversationFolder(), name), text);
  }

  return new FileConversationStore({
    folder: path.join(temp.path(), 'workspace'),
    onProblem: () => undefined,
  });
}

/** What reading the store's migration messages throws, or undefined when it reads. */
async function failureOf(store: FileConversationStore): Promise<unknown> {
  return collect(store.userMessagesForMigration(CONVERSATION)).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );
}

/** A file outside the conversation that looks like a valid history, with a marker in its text. */
async function foreignHistory(): Promise<string> {
  const foreign = path.join(temp.path(), 'foreign-history');

  await writeFile(foreign, JSON.stringify([{ role: 'user', content: 'FOREIGN-TEXT', at: 1 }]));

  return foreign;
}

/** The failure is the store's `failed`, and nothing it shows holds `text`. */
function expectFailedWithout(params: { failure: unknown; text: string }): void {
  expect(params.failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
  expect(inspect(params.failure, { depth: 8 })).not.toContain(params.text);
}

function expectContentFreeRefusal(failure: unknown): void {
  expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });

  const shown = inspect(failure, { depth: 8 });

  expect(shown).not.toContain('FOREIGN-TEXT');
  expect(shown).not.toContain('foreign-history');
}

describe('the user messages of a conversation stored in the oldest form', () => {
  it('are its history.json user messages, each with its place in the array as seq', async () => {
    const store = await storeWith({ 'history.json': JSON.stringify(MESSAGES) });

    expect(await collect(store.userMessagesForMigration(CONVERSATION))).toEqual([
      { seq: 0, entry: MESSAGES[0] },
      { seq: 4, entry: MESSAGES[4] },
      { seq: 5, entry: MESSAGES[5] },
    ]);
  });

  it('leave the history the model continues from empty, as before', async () => {
    const store = await storeWith({ 'history.json': JSON.stringify(MESSAGES) });

    expect(await collect(store.history({ id: CONVERSATION }).read())).toEqual([]);
  });

  it('are those of history.jsonl when the conversation has one, which history.json never overrides', async () => {
    const record = (seq: number, role: string) => ({
      seq,
      entry: { role, content: `m${String(seq)}`, ...(role === 'assistant' && { toolCalls: [] }) },
    });
    const lines = [record(0, 'user'), record(1, 'assistant'), record(2, 'user')];
    const store = await storeWith({
      'history.jsonl': `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`,
      'history.json': JSON.stringify(MESSAGES),
    });

    expect((await collect(store.userMessagesForMigration(CONVERSATION))).map((r) => r.seq)).toEqual(
      [0, 2],
    );
  });

  it('are none for a conversation with neither file, or an empty array', async () => {
    const none = await storeWith({});

    expect(await collect(none.userMessagesForMigration(CONVERSATION))).toEqual([]);

    const empty = await storeWith({ 'history.json': '[]' });

    expect(await collect(empty.userMessagesForMigration(CONVERSATION))).toEqual([]);
  });

  it('are refused with a store error that never shows what the file holds', async () => {
    const broken = [
      JSON.stringify([{ role: 'user', content: 12, at: 1 }, 'PRIVATE-TEXT']),
      JSON.stringify({ role: 'user', content: 'PRIVATE-TEXT' }),
      'PRIVATE-TEXT [',
    ];

    for (const text of broken) {
      const store = await storeWith({ 'history.json': text });

      expectFailedWithout({ failure: await failureOf(store), text: 'PRIVATE-TEXT' });
    }
  });

  it('are read with the parts of a skill prompt, and an unknown key of a message is dropped', async () => {
    const message = {
      role: 'user',
      content: 'run the skill',
      origin: 'user',
      parts: [
        { type: 'text', text: 'run ' },
        { type: 'skill', name: 'review' },
      ],
      at: 40,
    };
    const store = await storeWith({
      // The schema is not strict: a key a later version no longer knows is stripped, not refused.
      'history.json': JSON.stringify([{ ...message, legacyFlag: true }]),
    });

    expect(await collect(store.userMessagesForMigration(CONVERSATION))).toEqual([
      { seq: 0, entry: message },
    ]);
  });

  it('are refused when history.json is a link, and the file it points to is never read', async () => {
    const store = await storeWith({});

    await symlink(await foreignHistory(), path.join(conversationFolder(), 'history.json'));

    expectContentFreeRefusal(await failureOf(store));
  });

  it('are refused when history.json is a folder', async () => {
    const store = await storeWith({});

    await mkdir(path.join(conversationFolder(), 'history.json'));

    const failure = await failureOf(store);

    expectContentFreeRefusal(failure);
    expect(inspect(failure, { depth: 8 })).toContain('not a regular file');
  });

  it('are refused when history.json is over the cap, without reading it', async () => {
    const store = await storeWith({ 'history.json': '[]' });

    // A sparse file: one byte over the cap takes no disk and is never read.
    await truncate(path.join(conversationFolder(), 'history.json'), MAX_LEGACY_HISTORY_BYTES + 1);

    const failure = await failureOf(store);

    expectContentFreeRefusal(failure);
    expect(inspect(failure, { depth: 8 })).toContain(
      `over ${String(MAX_LEGACY_HISTORY_BYTES)} bytes`,
    );
  });

  it('are refused when history.jsonl is a link, and history.json beside it does not stand in', async () => {
    const store = await storeWith({ 'history.json': JSON.stringify(MESSAGES) });

    await symlink(await foreignHistory(), path.join(conversationFolder(), 'history.jsonl'));

    expectContentFreeRefusal(await failureOf(store));
  });
});

/** A task snapshot as an older version wrote it: no `kind`, which the current schema requires. */
const OLD_TASK = {
  id: 't1',
  callId: CALL,
  command: 'ls',
  description: 'List',
  status: 'completed',
  startedAt: 1,
  endedAt: 2,
  exitCode: 0,
  output: 'out',
};
const NOTICE_CONTEXT = {
  callId: CALL,
  reason: 'wait',
  startedAt: 1,
  durationMs: 1,
  userMessagesSinceStart: 0,
};
const REJECTED_NOTICE = {
  role: 'notice',
  notice: { kind: 'task-finished', task: OLD_TASK, context: NOTICE_CONTEXT },
  at: 13,
};
const ACCEPTED_NOTICE = {
  role: 'notice',
  notice: {
    kind: 'task-finished',
    task: { ...OLD_TASK, kind: 'task' },
    context: NOTICE_CONTEXT,
  },
  at: 14,
};
const ASSISTANT = { role: 'assistant', content: 'one', toolCalls: [], at: 11 };
const TOOL = { role: 'tool', toolCallId: CALL, content: 'out', isError: false, at: 12 };
const SUMMARY = {
  role: 'summary',
  summarized: 3,
  kept: 1,
  summarizer: 'model',
  sections: [],
  at: 31,
};
const USER = { role: 'user', content: 'first', at: 10 };
const USER_WITH_PARTS = {
  role: 'user',
  content: 'third',
  id: '7c3e1a90-2b4d-4e6f-8a1c-3d5e7f9b0a12',
  parts: [{ type: 'text', text: 'third' }],
  at: 30,
};

function jsonlOf(entries: readonly unknown[]): string {
  return entries.map((entry, seq) => `${JSON.stringify({ seq, entry })}\n`).join('');
}

describe('the user messages of a conversation with a history.jsonl', () => {
  const entries = [
    USER,
    ASSISTANT,
    TOOL,
    REJECTED_NOTICE,
    SUMMARY,
    ACCEPTED_NOTICE,
    USER_WITH_PARTS,
  ];

  it('are its user records, whatever the other entries are, and an old notice does not fail them', async () => {
    const store = await storeWith({ 'history.jsonl': jsonlOf(entries) });

    expect(await collect(store.userMessagesForMigration(CONVERSATION))).toEqual([
      { seq: 0, entry: USER },
      { seq: 6, entry: USER_WITH_PARTS },
    ]);
  });

  it('give the model its history with the notice of the old shape read as the current one', async () => {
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

  it('skip a notice the schema accepts, and read the history the model continues from whole', async () => {
    const store = await storeWith({ 'history.jsonl': jsonlOf([ACCEPTED_NOTICE, USER, ASSISTANT]) });

    expect(await collect(store.userMessagesForMigration(CONVERSATION))).toEqual([
      { seq: 1, entry: USER },
    ]);
    expect(await collect(store.history({ id: CONVERSATION }).read())).toHaveLength(3);
  });

  it('are refused, content-free, when a line in the middle is not JSON', async () => {
    const [first, last] = [jsonlOf([USER]), JSON.stringify({ seq: 2, entry: USER })];
    const store = await storeWith({ 'history.jsonl': `${first}PRIVATE-TEXT {\n${last}\n` });

    expectFailedWithout({ failure: await failureOf(store), text: 'PRIVATE-TEXT' });
  });

  it('skip a last line that was cut off', async () => {
    const store = await storeWith({
      'history.jsonl': `${jsonlOf([USER, ASSISTANT])}{"seq":2,"entry":{"role":"user","content":"cut`,
    });

    expect(await collect(store.userMessagesForMigration(CONVERSATION))).toEqual([
      { seq: 0, entry: USER },
    ]);
  });

  it('are refused, content-free, when a user record is not valid', async () => {
    const entry = { role: 'user', content: 12, note: 'PRIVATE-TEXT' };
    const store = await storeWith({ 'history.jsonl': jsonlOf([entry]) });
    const failure = await failureOf(store);

    expectFailedWithout({ failure, text: 'PRIVATE-TEXT' });
    expect(failure).toBeInstanceOf(Error);
    // The zod issue text and the received value are not in the message either.
    if (failure instanceof Error) expect(failure.message).not.toMatch(/Invalid|Expected|received/i);
  });

  it('are refused, content-free, when a line is missing, a seq is repeated or a line is no record', async () => {
    const lines = (...seqs: number[]) =>
      seqs.map((seq) => `${JSON.stringify({ seq, entry: ASSISTANT })}\n`).join('');
    const broken = {
      missing: `${jsonlOf([USER])}${lines(2)}`,
      repeated: `${jsonlOf([USER, ASSISTANT])}${lines(1)}`,
      skippedAfterNotice: `${jsonlOf([USER, REJECTED_NOTICE])}${lines(3)}`,
      noSeq: `${jsonlOf([USER])}{"entry":{"role":"assistant","note":"PRIVATE-TEXT"}}\n${lines(2)}`,
      noEntry: `${jsonlOf([USER])}{"seq":1,"note":"PRIVATE-TEXT"}\n${lines(2)}`,
      notAnObject: `${jsonlOf([USER])}"PRIVATE-TEXT"\n${lines(2)}`,
    };

    for (const text of Object.values(broken)) {
      const store = await storeWith({ 'history.jsonl': text });
      const failure = await failureOf(store);

      expectFailedWithout({ failure, text: 'PRIVATE-TEXT' });
      expect(inspect(failure, { depth: 8 })).not.toContain('"entry"');
    }
  });

  it('are streamed: the first user is yielded while a bad line far on is not yet read, and it fails only when reached', async () => {
    const filler = { ...ASSISTANT, content: 'x'.repeat(1024) };
    const lines = [{ seq: 0, entry: USER }];

    for (let seq = 1; seq <= 20_000; seq += 1) lines.push({ seq, entry: filler });

    const store = await storeWith({
      // A buffering reader would fail on the bad line before yielding anything.
      'history.jsonl': `${lines.map((line) => `${JSON.stringify(line)}\n`).join('')}PRIVATE-TEXT {\n${JSON.stringify({ seq: 20_002, entry: USER })}\n`,
    });
    const reading = store.userMessagesForMigration(CONVERSATION);

    expect(await reading.next()).toEqual({ done: false, value: { seq: 0, entry: USER } });

    const failure = await collect(reading).then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );

    expectFailedWithout({ failure, text: 'PRIVATE-TEXT' });
  });
});
