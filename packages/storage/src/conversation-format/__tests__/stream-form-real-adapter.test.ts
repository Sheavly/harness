import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import {
  migrationStreamOf,
  oldStreamOf,
  storedLogOf,
  userMessagesOf,
} from '@sheavly/runtime/testing/old-stream.fake';
import { collect } from '../../testing/collect.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { FileConversationStore } from '../../conversation-store/conversation-store.service.js';
import { conversationFilesOf } from '../conversation-files.helper.js';

// The moved readers over the REAL files adapter (`conversationFilesOf`, the line reader of the
// storage layer), not an in-memory stand-in: what the old store readers did with a file on disk
// (a torn last line, line endings, a byte-order mark, bytes that are not UTF-8, the line cap, a
// missing file) is pinned here with values written by hand. The expected values do not come from
// the readers.

const temp = useTempFolder('stream-form-real-adapter-');
const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000c1');
/** The port's longest line, in bytes: 32 MiB. */
const CAP = 32 * 1024 * 1024;

/** A valid stream entry: a text delta of the main session, with the `seq` the line has. */
const entryLine = (seq: number, text = 'hi') =>
  `{"seq":${String(seq)},"sessionId":"main","at":1,"kind":"event","event":{"seq":${String(seq)},"type":"text_delta","text":"${text}"}}`;
const startedLine = (seq: number) =>
  `{"seq":${String(seq)},"sessionId":"main","at":1,"kind":"update","update":{"type":"session_started","session":{"id":"main","rootId":"main","depth":1,"title":"Chat","state":"running","startedAt":1}}}`;
const userRecord = (seq: number, content: string) =>
  `{"seq":${String(seq)},"entry":{"role":"user","content":"${content}","at":${String(seq)}}}`;

function folder(): string {
  return path.join(temp.path(), 'workspace', 'conversations', ID);
}

/** The conversation's real files with `named` written (a string or bytes), and the adapter over them. */
async function filesWith(named: Record<string, string | Buffer> = {}): Promise<ConversationFiles> {
  await mkdir(folder(), { recursive: true });

  for (const [name, content] of Object.entries(named)) {
    await writeFile(path.join(folder(), name), content);
  }

  const store = new FileConversationStore({
    folder: path.join(temp.path(), 'workspace'),
    onProblem: () => undefined,
  });

  return conversationFilesOf({ id: ID, folder: folder(), store });
}

const streamWith = async (content: string | Buffer) => filesWith({ 'stream.jsonl': content });

/** What `read` throws, or undefined when it reads to its end. */
async function failureOf(read: () => AsyncIterable<unknown>): Promise<unknown> {
  return collect(read()).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );
}

const seqsOf = async (entries: AsyncIterable<{ seq: number }>) =>
  (await collect(entries)).map(({ seq }) => seq);

/** Both stream readers refuse `files` as a damaged stream that says `says` and never shows `never`. */
async function expectDamaged(params: {
  files: ConversationFiles;
  says: string;
  never: string;
}): Promise<void> {
  const { files, says, never } = params;

  for (const read of [() => oldStreamOf(files), () => migrationStreamOf({ files })]) {
    const failure = await failureOf(read);

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed', damaged: true });
    expect(inspect(failure, { depth: 8 })).toContain(says);
    expect(inspect(failure, { depth: 8 })).not.toContain(never);
  }
}

/** Both stream readers over `files`, which must agree. */
async function bothSeqs(files: ConversationFiles) {
  return {
    strict: await seqsOf(oldStreamOf(files)),
    migration: await seqsOf(migrationStreamOf({ files })),
  };
}

describe('a torn last line, as the real file reader yields it', () => {
  it('is skipped when it is not JSON', async () => {
    const files = await streamWith(`${entryLine(0)}\n${entryLine(1)}\n{"seq":2,"sessionId":"ma`);

    expect(await bothSeqs(files)).toEqual({ strict: [0, 1], migration: [0, 1] });
  });

  it('is skipped when it is valid JSON with no newline after it', async () => {
    const files = await streamWith(`${entryLine(0)}\n${entryLine(1)}`);

    expect(await bothSeqs(files)).toEqual({ strict: [0], migration: [0] });
  });

  it('is skipped in the history log too', async () => {
    const files = await filesWith({
      'history.jsonl': `${userRecord(0, 'first')}\n${userRecord(1, 'second')}`,
    });

    expect((await collect(userMessagesOf(files))).map(({ seq }) => seq)).toEqual([0]);
  });
});

describe('the bytes of a line', () => {
  it('may end in CRLF: the carriage return is JSON whitespace, so every line reads', async () => {
    const files = await streamWith(`${entryLine(0)}\r\n${entryLine(1)}\r\n`);

    expect(await bothSeqs(files)).toEqual({ strict: [0, 1], migration: [0, 1] });
  });

  it('may not begin with a byte-order mark: the first line is then not valid JSON, as before', async () => {
    const files = await streamWith(`\uFEFF${entryLine(0, 'PRIVATE')}\n${entryLine(1)}\n`);

    await expectDamaged({ files, says: 'line 1 is not valid JSON', never: 'PRIVATE' });
  });

  it('is read whole when a multi-byte character falls across the chunks of the file', async () => {
    const text = 'é'.repeat(50);
    const lines = Array.from({ length: 5000 }, (_, seq) => entryLine(seq, text));
    const files = await streamWith(`${lines.join('\n')}\n`);
    const read = await collect(oldStreamOf(files));

    expect(read).toHaveLength(5000);
    expect(read.every((entry) => entry.kind === 'event')).toBe(true);
    expect(
      read.every(
        (entry) =>
          entry.kind === 'event' && entry.event.type === 'text_delta' && entry.event.text === text,
      ),
    ).toBe(true);
  });

  it('reads a byte that is not UTF-8 as the replacement character, and the line number stays right', async () => {
    const bad = Buffer.concat([
      Buffer.from(
        `${entryLine(0)}\n{"seq":1,"sessionId":"main","at":1,"kind":"event","event":{"seq":1,"type":"text_delta","text":"a`,
      ),
      Buffer.from([0xff]),
      Buffer.from(`b"}}\n${entryLine(2)}\n`),
    ]);
    const read = await collect(oldStreamOf(await streamWith(bad)));
    const second = read[1];

    expect(read.map(({ seq }) => seq)).toEqual([0, 1, 2]);
    expect(
      second?.kind === 'event' && second.event.type === 'text_delta' && second.event.text,
    ).toBe('a\uFFFDb');
  });
});

describe('line numbers in what a damaged stream says', () => {
  it('count from 1 and count a blank line', async () => {
    const files = await streamWith(`${entryLine(0)}\n\n${entryLine(1)}\n`);

    for (const read of [() => oldStreamOf(files), () => migrationStreamOf({ files })]) {
      expect(inspect(await failureOf(read), { depth: 8 })).toContain('line 2 is not valid JSON');
    }
  });

  it('name the first line when it is the damaged one', async () => {
    const files = await streamWith('not json\n');

    expect(inspect(await failureOf(() => oldStreamOf(files)), { depth: 8 })).toContain(
      'line 1 is not valid JSON',
    );
  });

  it('are those of a file of only blank lines: the first blank line is not valid JSON', async () => {
    const files = await streamWith('\n\n\n');

    expect(inspect(await failureOf(() => oldStreamOf(files)), { depth: 8 })).toContain(
      'line 1 is not valid JSON',
    );
  });
});

describe('a stream with nothing in it', () => {
  it('is empty when the file is empty', async () => {
    const files = await streamWith('');

    expect(await bothSeqs(files)).toEqual({ strict: [], migration: [] });
  });

  it('is empty when the file is not there, for every reader', async () => {
    const files = await filesWith();

    expect(await bothSeqs(files)).toEqual({ strict: [], migration: [] });
    expect(await collect(userMessagesOf(files))).toEqual([]);
    expect((await storedLogOf(files)).sessions).toEqual([]);
  });

  it('is read the same in every pass, as the steps read it many times', async () => {
    const files = await streamWith(`${entryLine(0)}\n${entryLine(1)}\n${entryLine(2)}\n{"seq`);

    for (let pass = 0; pass < 4; pass += 1) {
      expect(await bothSeqs(files)).toEqual({ strict: [0, 1, 2], migration: [0, 1, 2] });
    }
  });
});

describe('the longest line the port reads', () => {
  /** A JSON string of exactly `bytes` bytes, as a line: not a stream entry, but valid JSON. */
  const stringOf = (bytes: number) => `"${'x'.repeat(bytes - 2)}"`;

  it('is accepted at the cap: the line is read, then judged as any line is', async () => {
    const files = await streamWith(`${stringOf(CAP)}\n`);
    const failure = await failureOf(() => oldStreamOf(files));

    expect(inspect(failure, { depth: 8 })).toContain('line 1 is not what it should be');
    expect(inspect(failure, { depth: 8 })).not.toContain('longer than');
  });

  it('is refused one byte over it as a damaged stream that shows nothing of the line', async () => {
    const files = await streamWith(`${entryLine(0)}\n${stringOf(CAP + 1)}\n`);

    await expectDamaged({
      files,
      says: `line 2 is longer than ${String(CAP)} bytes`,
      never: 'xxxxxxxx',
    });
  });

  it('is refused for a last line with no newline too', async () => {
    const files = await streamWith(`${entryLine(0)}\n${'x'.repeat(CAP + 1)}`);

    expect(inspect(await failureOf(() => oldStreamOf(files)), { depth: 8 })).toContain(
      'is longer than',
    );
  });
});

describe('the oldest history, one history.json holding an array of messages', () => {
  const messages = [
    { role: 'user', content: 'first', at: 10 },
    { role: 'assistant', content: 'one', toolCalls: [], at: 11 },
    { role: 'user', content: 'second', at: 12 },
  ];

  it('gives its user messages at their place in the array', async () => {
    const files = await filesWith({ 'history.json': JSON.stringify(messages) });

    expect(await collect(userMessagesOf(files))).toEqual([
      { seq: 0, entry: messages[0] },
      { seq: 2, entry: messages[2] },
    ]);
  });

  it('is read whole when it is written over several lines', async () => {
    const files = await filesWith({ 'history.json': JSON.stringify(messages, undefined, 2) });

    expect((await collect(userMessagesOf(files))).map(({ seq }) => seq)).toEqual([0, 2]);
  });

  it('gives no message for an empty array, and none for no file', async () => {
    expect(await collect(userMessagesOf(await filesWith({ 'history.json': '[]' })))).toEqual([]);
    expect(await collect(userMessagesOf(await filesWith()))).toEqual([]);
  });

  it('is refused, naming what is wrong and never what it holds, when it is not an array or not JSON', async () => {
    const wanted = [
      ['{"role":"PRIVATE"}', 'it is not an array of messages'],
      ['PRIVATE [', 'it is not valid JSON'],
    ] as const;

    for (const [text, said] of wanted) {
      const files = await filesWith({ 'history.json': text });
      const failure = await failureOf(() => userMessagesOf(files));

      expect(inspect(failure, { depth: 8 })).toContain(said);
      expect(inspect(failure, { depth: 8 })).not.toContain('PRIVATE');
    }
  });

  it('is refused when a single line of it is past the port’s line cap', async () => {
    const files = await filesWith({ 'history.json': `[${'0,'.repeat(CAP / 2)}0]` });
    const failure = await failureOf(() => userMessagesOf(files));

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(inspect(failure, { depth: 8 })).toContain('is longer than');
    expect(inspect(failure, { depth: 8 })).not.toContain('0,0,0,0');
  });
});

describe('what a history file may be on disk, which the readers do not check by kind', () => {
  const second = JSON.stringify([{ role: 'user', content: 'older', at: 1 }]);

  it('refuses a history.jsonl that is a symbolic link, and so a foreign file never stands in', async () => {
    const files = await filesWith({ foreign: userRecord(0, 'PRIVATE') });

    await symlink(path.join(folder(), 'foreign'), path.join(folder(), 'history.jsonl'));

    const failure = await failureOf(() => userMessagesOf(files));

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
    expect(inspect(failure, { depth: 8 })).toContain('not a regular file');
    expect(inspect(failure, { depth: 8 })).not.toContain('PRIVATE');
  });

  it('refuses a history.json that is a symbolic link', async () => {
    const files = await filesWith({ foreign: second });

    await symlink(path.join(folder(), 'foreign'), path.join(folder(), 'history.json'));

    expect(inspect(await failureOf(() => userMessagesOf(files)), { depth: 8 })).toContain(
      'not a regular file',
    );
  });

  it('falls through a history.jsonl that is a folder to history.json, which the old reader refused', async () => {
    const files = await filesWith({ 'history.json': second });

    await mkdir(path.join(folder(), 'history.jsonl'));

    expect(await collect(userMessagesOf(files))).toEqual([
      { seq: 0, entry: { role: 'user', content: 'older', at: 1 } },
    ]);
  });

  it('has no history for a history.jsonl that is a folder and no history.json', async () => {
    const files = await filesWith();

    await mkdir(path.join(folder(), 'history.jsonl'));

    expect(await collect(userMessagesOf(files))).toEqual([]);
  });
});

describe('the stored log the tree step builds its tree from', () => {
  it('carries the sessions of a stream whose last line was torn', async () => {
    const files = await streamWith(`${startedLine(0)}\n${entryLine(1)}\n{"seq":2,"sess`);
    const log = await storedLogOf(files);

    expect(log.sessions.map(({ id, state }) => [id, state])).toEqual([['main', 'running']]);
  });

  it('refuses a stream with a gap in its seq, naming the two numbers', async () => {
    const files = await streamWith(`${startedLine(0)}\n${entryLine(2)}\n`);

    await expect(storedLogOf(files)).rejects.toMatchObject({
      name: 'StoreError',
      message: expect.stringContaining('skip from 1 to 2') as string,
    });
  });
});
