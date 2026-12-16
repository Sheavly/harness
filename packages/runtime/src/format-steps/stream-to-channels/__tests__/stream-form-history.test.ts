import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { textFilesOf } from '../../../testing/text-files.fake.js';
import { userMessageRecords } from '../stream-form-history.helper.js';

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

/** What reading the user messages throws, or undefined when it reads. */
async function failureOf(files: ConversationFiles): Promise<unknown> {
  return collect(userMessageRecords(files)).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );
}

/** The failure is the store's `failed`, and nothing it shows holds `text`. */
function expectFailedWithout(params: { failure: unknown; text: string }): void {
  expect(params.failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
  expect(inspect(params.failure, { depth: 8 })).not.toContain(params.text);
}

describe('the user messages of a conversation stored in the oldest form', () => {
  it('are its history.json user messages, each with its place in the array as seq', async () => {
    const files = textFilesOf({ files: { 'history.json': JSON.stringify(MESSAGES) } });

    expect(await collect(userMessageRecords(files))).toEqual([
      { seq: 0, entry: MESSAGES[0] },
      { seq: 4, entry: MESSAGES[4] },
      { seq: 5, entry: MESSAGES[5] },
    ]);
  });

  it('are those of history.jsonl when the conversation has one, which history.json never overrides', async () => {
    const record = (seq: number, role: string) => ({
      seq,
      entry: { role, content: `m${String(seq)}`, ...(role === 'assistant' && { toolCalls: [] }) },
    });
    const lines = [record(0, 'user'), record(1, 'assistant'), record(2, 'user')];
    const files = textFilesOf({
      files: {
        'history.jsonl': `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`,
        'history.json': JSON.stringify(MESSAGES),
      },
    });

    expect((await collect(userMessageRecords(files))).map((r) => r.seq)).toEqual([0, 2]);
  });

  it('are none for a conversation with neither file, or an empty array', async () => {
    expect(await collect(userMessageRecords(textFilesOf({ files: {} })))).toEqual([]);
    expect(
      await collect(userMessageRecords(textFilesOf({ files: { 'history.json': '[]' } }))),
    ).toEqual([]);
  });

  it('are refused for a history.json that is empty: it is a file with no array', async () => {
    expectFailedWithout({
      failure: await failureOf(textFilesOf({ files: { 'history.json': '' } })),
      text: 'PRIVATE-TEXT',
    });
  });

  it('are refused with a store error that never shows what the file holds', async () => {
    const broken = [
      JSON.stringify([{ role: 'user', content: 12, at: 1 }, 'PRIVATE-TEXT']),
      JSON.stringify({ role: 'user', content: 'PRIVATE-TEXT' }),
      'PRIVATE-TEXT [',
    ];

    for (const text of broken) {
      const files = textFilesOf({ files: { 'history.json': text } });

      expectFailedWithout({ failure: await failureOf(files), text: 'PRIVATE-TEXT' });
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
    const files = textFilesOf({
      // The schema is not strict: a key a later version no longer knows is stripped, not refused.
      files: { 'history.json': JSON.stringify([{ ...message, legacyFlag: true }]) },
    });

    expect(await collect(userMessageRecords(files))).toEqual([{ seq: 0, entry: message }]);
  });

  it('are read from a history.json that holds several lines, as an array written with indentation is', async () => {
    const files = textFilesOf({
      files: { 'history.json': JSON.stringify(MESSAGES, undefined, 2) },
    });

    expect((await collect(userMessageRecords(files))).map(({ seq }) => seq)).toEqual([0, 4, 5]);
  });

  it('are refused when history.json is a link, and the file it points to is never read', async () => {
    const files = textFilesOf({
      files: { 'history.json': JSON.stringify([{ role: 'user', content: 'FOREIGN-TEXT', at: 1 }]) },
      links: ['history.json'],
    });
    const failure = await failureOf(files);

    expectFailedWithout({ failure, text: 'FOREIGN-TEXT' });
    expect(inspect(failure, { depth: 8 })).toContain('not a regular file');
  });

  it('are refused when history.json is past the longest line the port reads, without holding it', async () => {
    const files = textFilesOf({
      files: { 'history.json': `[${'0,'.repeat(2000)}0]` },
      maxLineBytes: 1000,
    });
    const failure = await failureOf(files);

    expectFailedWithout({ failure, text: '0,0,0,0' });
    expect(inspect(failure, { depth: 8 })).toContain('is longer than');
  });

  it('are refused when history.jsonl is a link, and history.json beside it does not stand in', async () => {
    const files = textFilesOf({
      files: { 'history.jsonl': 'FOREIGN-TEXT\n', 'history.json': JSON.stringify(MESSAGES) },
      links: ['history.jsonl'],
    });

    expectFailedWithout({ failure: await failureOf(files), text: 'FOREIGN-TEXT' });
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

const logOf = (text: string) => textFilesOf({ files: { 'history.jsonl': text } });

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
    expect(await collect(userMessageRecords(logOf(jsonlOf(entries))))).toEqual([
      { seq: 0, entry: USER },
      { seq: 6, entry: USER_WITH_PARTS },
    ]);
  });

  it('skip a notice the schema accepts', async () => {
    expect(
      await collect(userMessageRecords(logOf(jsonlOf([ACCEPTED_NOTICE, USER, ASSISTANT])))),
    ).toEqual([{ seq: 1, entry: USER }]);
  });

  it('are refused, content-free, when a line in the middle is not JSON', async () => {
    const [first, last] = [jsonlOf([USER]), JSON.stringify({ seq: 2, entry: USER })];
    const files = logOf(`${first}PRIVATE-TEXT {\n${last}\n`);

    expectFailedWithout({ failure: await failureOf(files), text: 'PRIVATE-TEXT' });
  });

  it('skip a last line that was cut off', async () => {
    const files = logOf(
      `${jsonlOf([USER, ASSISTANT])}{"seq":2,"entry":{"role":"user","content":"cut`,
    );

    expect(await collect(userMessageRecords(files))).toEqual([{ seq: 0, entry: USER }]);
  });

  it('are refused, content-free, when a user record is not valid', async () => {
    const entry = { role: 'user', content: 12, note: 'PRIVATE-TEXT' };
    const failure = await failureOf(logOf(jsonlOf([entry])));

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
      const failure = await failureOf(logOf(text));

      expectFailedWithout({ failure, text: 'PRIVATE-TEXT' });
      expect(inspect(failure, { depth: 8 })).not.toContain('"entry"');
    }
  });

  it('are streamed: the first user is yielded while a bad line far on is not yet read, and it fails only when reached', async () => {
    const filler = { ...ASSISTANT, content: 'x'.repeat(1024) };
    const lines = [{ seq: 0, entry: USER }];

    for (let seq = 1; seq <= 20_000; seq += 1) lines.push({ seq, entry: filler });

    const files = logOf(
      // A buffering reader would fail on the bad line before yielding anything.
      `${lines.map((line) => `${JSON.stringify(line)}\n`).join('')}PRIVATE-TEXT {\n${JSON.stringify({ seq: 20_002, entry: USER })}\n`,
    );
    const reading = userMessageRecords(files)[Symbol.asyncIterator]();

    expect(await reading.next()).toEqual({ done: false, value: { seq: 0, entry: USER } });

    const later = await reading.next().then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );

    expectFailedWithout({ failure: later, text: 'PRIVATE-TEXT' });
  });
});
