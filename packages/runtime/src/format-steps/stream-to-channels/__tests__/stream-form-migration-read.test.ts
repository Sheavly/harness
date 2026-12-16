import { describe, expect, it } from 'vitest';
import { inspect } from 'node:util';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { textFilesOf } from '../../../testing/text-files.fake.js';
import { migrationStreamEntries, strictStreamEntries } from '../stream-form-lines.helper.js';

const SESSION = '7c3e1a90-2b4d-4e6f-8a1c-3d5e7f9b0a12';
const MODEL = '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30';
const SECRET = 'INVENTED-SECRET-TEXT';

const base = (seq: number) => ({ seq, at: seq, sessionId: SESSION });

const sessionLine = (seq: number, session: Record<string, unknown> = {}) => ({
  ...base(seq),
  kind: 'update',
  update: {
    type: 'session_idle',
    session: {
      id: SESSION,
      rootId: SESSION,
      depth: 1,
      title: 'Chat',
      state: 'idle',
      lastOutcome: 'completed',
      startedAt: 1,
      modelId: MODEL,
      effort: 'low',
      ...session,
    },
  },
});

const deltaLine = (seq: number, text = 'hi') => ({
  ...base(seq),
  kind: 'event',
  event: { seq, type: 'text_delta', text },
});

/** An event of a kind the schema no longer has. */
const retiredLine = (seq: number, type = 'retired_event') => ({
  ...base(seq),
  kind: 'event',
  event: { seq, type, note: SECRET },
});

/** A retired event whose line carries no `seq` of its own. */
const retiredWithoutSeq = () => {
  const { seq: _seq, ...rest } = retiredLine(0);

  return rest;
};

/** A `harness_notice` whose notice is of a shape the schema does not know. */
const oldNoticeLine = (seq: number) => ({
  ...base(seq),
  kind: 'event',
  event: { seq, type: 'harness_notice', notice: { kind: 'old-notice', text: SECRET } },
});

const jsonl = (lines: readonly unknown[]) => lines.map((line) => JSON.stringify(line)).join('\n');

/** The conversation's files with `stream` as its `stream.jsonl`. */
const filesWith = (stream: string, maxLineBytes?: number): ConversationFiles =>
  textFilesOf({ files: { 'stream.jsonl': stream }, ...(maxLineBytes && { maxLineBytes }) });

async function migrationRead(params: { files: ConversationFiles }) {
  const labels: string[] = [];
  const entries = await collect(
    migrationStreamEntries({ files: params.files, onSkipped: (label) => labels.push(label) }),
  );

  return { seqs: entries.map(({ seq }) => seq), labels };
}

async function failureOf(files: ConversationFiles): Promise<unknown> {
  return collect(migrationStreamEntries({ files })).then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );
}

function expectContentFree(failure: unknown, line: number): void {
  expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed' });
  expect(inspect(failure, { depth: 8 })).toContain(`line ${String(line)}`);
  expect(inspect(failure, { depth: 8 })).not.toContain(SECRET);
}

describe('the stream the migration reads', () => {
  it('skips an event the schema no longer knows and a notice that does not fit, and counts them', async () => {
    const files = filesWith(
      `${jsonl([
        sessionLine(0),
        retiredLine(1),
        deltaLine(2),
        oldNoticeLine(3),
        sessionLine(4, { title: 'Next' }),
      ])}\n`,
    );

    expect(await migrationRead({ files })).toEqual({
      seqs: [0, 2, 4],
      labels: ['retired_event', 'harness_notice'],
    });
  });

  it('yields what the stream without the retired entries yields', async () => {
    const lines = [sessionLine(0), deltaLine(2), sessionLine(4)];
    const withRetired = filesWith(
      `${jsonl([lines[0], retiredLine(1), lines[1], oldNoticeLine(3), lines[2]])}\n`,
    );
    const read = await collect(migrationStreamEntries({ files: withRetired }));

    expect(read).toEqual(lines);
  });

  it('keeps refusing a retired event in the middle in the strict read, naming its line and not what it holds', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), retiredLine(1), deltaLine(2)])}\n`);
    const strict = await collect(strictStreamEntries(files)).then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );

    expectContentFree(strict, 2);
  });

  it('reads a conversation with no stream as empty in the strict read', async () => {
    expect(await collect(strictStreamEntries(textFilesOf({ files: {} })))).toEqual([]);
  });

  it('fails on a session update that is not valid, without showing it', async () => {
    const files = filesWith(
      `${jsonl([sessionLine(0), sessionLine(1, { state: SECRET }), deltaLine(2)])}\n`,
    );

    expectContentFree(await failureOf(files), 2);
  });

  it('fails on an event of a known kind with a field that is wrong', async () => {
    const bad = { ...base(1), kind: 'event', event: { seq: 1, type: 'text_delta', text: 7 } };
    const files = filesWith(`${jsonl([sessionLine(0), bad])}\n`);

    expectContentFree(await failureOf(files), 2);
  });

  it('fails on a line in the middle that is not JSON, without showing it', async () => {
    const files = filesWith(`${jsonl([sessionLine(0)])}\n{${SECRET}\n${jsonl([deltaLine(2)])}\n`);

    expectContentFree(await failureOf(files), 2);
  });

  it('fails on an entry that is not an object, and on an event with no type', async () => {
    for (const odd of [
      '"text"',
      JSON.stringify({ ...base(1), kind: 'event', event: { seq: 1 } }),
    ]) {
      const files = filesWith(`${jsonl([sessionLine(0)])}\n${odd}\n`);

      expectContentFree(await failureOf(files), 2);
    }
  });

  it('skips a last line that was cut off, as the stream reader does', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), deltaLine(1)])}\n{"seq":2,"at`);

    expect(await migrationRead({ files })).toEqual({ seqs: [0, 1], labels: [] });
  });

  it('skips a last line that was cut off in the strict read too', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), deltaLine(1)])}\n{"seq":2,"at`);

    expect((await collect(strictStreamEntries(files))).map(({ seq }) => seq)).toEqual([0, 1]);
  });

  it('has nothing for a conversation with no stream', async () => {
    expect(await migrationRead({ files: textFilesOf({ files: {} }) })).toEqual({
      seqs: [],
      labels: [],
    });
  });

  it('names each skipped entry by its event type', async () => {
    const files = filesWith(
      `${jsonl([
        sessionLine(0),
        retiredLine(1, 'output_continuation'),
        retiredLine(2, 'usage_v1'),
        oldNoticeLine(3),
        retiredLine(4, 'usage_v1'),
      ])}\n`,
    );

    expect(await migrationRead({ files })).toEqual({
      seqs: [0],
      labels: ['output_continuation', 'usage_v1', 'harness_notice', 'usage_v1'],
    });
  });

  it('names an event type that is not a plain identifier as (other), never by what it says', async () => {
    const types = ['has space', 'UPPER', 'x'.repeat(200), 'tab\tbell\u0007', 'a'.repeat(48)];
    const files = filesWith(
      `${jsonl([sessionLine(0), ...types.map((type, index) => retiredLine(index + 1, type))])}\n`,
    );

    expect(await migrationRead({ files })).toEqual({
      seqs: [0],
      labels: ['(other)', '(other)', '(other)', '(other)', 'a'.repeat(48)],
    });
  });
});

describe('the seq of the lines of the stream the migration reads', () => {
  it('fails on a line missing from the stream, saying where and nothing of what it holds', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), deltaLine(2)])}\n`);
    const failure = await failureOf(files);

    expectContentFree(failure, 2);
    expect(inspect(failure, { depth: 8 })).toContain('skips from 1 to 2');
  });

  it('fails on a line whose seq repeats the one before', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), deltaLine(1), deltaLine(1, SECRET)])}\n`);

    expectContentFree(await failureOf(files), 3);
  });

  it('fails on a skipped line that carries the wrong seq', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), retiredLine(5), deltaLine(2)])}\n`);

    expectContentFree(await failureOf(files), 2);
  });

  it('counts a skipped line as using its seq, so a gap after it is found', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), retiredLine(1), deltaLine(3)])}\n`);
    const failure = await failureOf(files);

    expectContentFree(failure, 3);
    expect(inspect(failure, { depth: 8 })).toContain('skips from 2 to 3');
  });

  it('does not compare a skipped line with no seq, and that is for that line only', async () => {
    const relaxed = filesWith(`${jsonl([sessionLine(0), retiredWithoutSeq(), deltaLine(2)])}\n`);

    expect(await migrationRead({ files: relaxed })).toEqual({
      seqs: [0, 2],
      labels: ['retired_event'],
    });

    const twice = filesWith(
      `${jsonl([sessionLine(0), retiredWithoutSeq(), retiredWithoutSeq(), deltaLine(2)])}\n`,
    );

    expectContentFree(await failureOf(twice), 4);
  });
});

describe('a line over the limit the port reads', () => {
  it('rejects the read as a damaged stream, naming the file and never the line', async () => {
    const files = filesWith(`${jsonl([sessionLine(0)])}\n${'x'.repeat(2000)}\n`, 1000);
    const failure = await failureOf(files);

    expect(failure).toMatchObject({ name: 'StoreError', reason: 'failed', damaged: true });
    expect(inspect(failure, { depth: 8 })).toContain('is longer than');
    expect(inspect(failure, { depth: 8 })).not.toContain('xxxxxxxx');
  });
});

describe('a stream that is read in several passes', () => {
  it('yields the same entries each time it is read, as the steps read it many times', async () => {
    const files = filesWith(`${jsonl([sessionLine(0), retiredLine(1), deltaLine(2)])}\n`);
    const first = await migrationRead({ files });

    for (let pass = 0; pass < 5; pass += 1) expect(await migrationRead({ files })).toEqual(first);
  });
});
