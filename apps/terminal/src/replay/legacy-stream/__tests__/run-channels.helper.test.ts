import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { story } from '@sheavly/runtime/testing/pre-channel-story.fake';
import { useTempFolders } from '../../../testing/temp-folders.fake.js';
import { RunConversionError } from '../../../errors/run-conversion.errors.js';
import { PreChannelError } from '@sheavly/runtime/errors/pre-channel.errors';
import { buildRunChannelEntries } from '../run-channels.helper.js';
import { conversionErrorOf } from '../run-channels.utils.js';
import { readRunStream } from '../run-stream.utils.js';
import { asSse } from '../testing/stream.fake.js';

const temp = useTempFolders();

/** A run folder with the files conversion reads; `messages` is the text of `messages.json`. */
async function runFolder(params: { sse?: string; messages?: string; meta?: string }) {
  const folder = await temp.make('run');
  const files = {
    'sessions.sse': params.sse,
    'messages.json': params.messages,
    'run.json': params.meta,
  };

  for (const [name, text] of Object.entries(files)) {
    if (text !== undefined) await writeFile(path.join(folder, name), text);
  }

  return folder;
}

async function reasonOf(folder: string): Promise<string | undefined> {
  try {
    await buildRunChannelEntries({ folder });
  } catch (caughtError) {
    return caughtError instanceof RunConversionError
      ? caughtError.reason
      : 'not a conversion error';
  }

  return undefined;
}

const { entries, history } = story();
const conversation = JSON.stringify(history.map(({ entry }) => entry));

describe('building the channel entries of a run saved with the old stream', () => {
  it('gives each entry its channel, in the order of the stream, with the prompt from the conversation', async () => {
    const folder = await runFolder({ sse: asSse(entries), messages: conversation });
    const built = await buildRunChannelEntries({ folder });
    const orders = built.map(({ order }) => order);

    expect(built.every(({ channel }) => typeof channel === 'string')).toBe(true);
    expect(orders).toEqual([...orders].sort((a, b) => Number(a) - Number(b)));
    expect(JSON.stringify(built)).toContain('first prompt');
    expect(JSON.stringify(built)).toContain('second prompt');
  });

  it('needs no run.json and judges only the user messages of the conversation', async () => {
    const withNotice = JSON.stringify([
      ...history.map(({ entry }) => entry),
      { role: 'notice', notice: { kind: 'older' }, at: 5 },
    ]);
    const folder = await runFolder({ sse: asSse(entries), messages: withNotice });

    expect((await buildRunChannelEntries({ folder })).length).toBeGreaterThan(0);
  });

  it('leaves a prompt without text when the conversation lacks it, and still converts', async () => {
    const folder = await runFolder({ sse: asSse(entries), messages: '[]' });
    const built = await buildRunChannelEntries({ folder });

    expect(JSON.stringify(built)).not.toContain('first prompt');
    expect(built.length).toBeGreaterThan(0);
  });

  it('refuses a run with no stream, no conversation, or one of either that cannot be read', async () => {
    expect(await reasonOf(await runFolder({ messages: conversation }))).toBe('no_stream');
    expect(await reasonOf(await runFolder({ sse: asSse(entries) }))).toBe('messages_missing');
    expect(await reasonOf(await runFolder({ sse: asSse(entries), messages: '{' }))).toBe(
      'messages_unreadable',
    );
    expect(
      await reasonOf(await runFolder({ sse: asSse(entries), messages: '[{"role":"user"}]' })),
    ).toBe('messages_unreadable');
    expect(
      await reasonOf(
        await runFolder({ sse: 'event: entry\nid: 0\ndata: not json\n\n', messages: conversation }),
      ),
    ).toBe('stream_unreadable');
  });

  it('tells a file that cannot be read for another reason as unexpected, never its path', async () => {
    const folder = await temp.make('missing');

    await mkdir(path.join(folder, 'sessions.sse'));

    expect(await reasonOf(folder)).toBe('unexpected');
  });
});

describe('the reason a failed build is told with', () => {
  it('is the builder’s own for a stream whose child has no parent in it, as a run’s files give it', async () => {
    const withoutMain = entries.filter((entry) => entry.sessionId !== 'session-main');
    const folder = await runFolder({ sse: asSse(withoutMain), messages: conversation });

    expect(await reasonOf(folder)).toBe('channel_mismatch');
  });

  it('is the builder’s own reason for a PreChannelError, with the error as its cause', () => {
    const cause = new PreChannelError({ reason: 'spawn_unmapped', channel: 'a1' });
    const told = conversionErrorOf(cause);

    expect(told).toBeInstanceOf(RunConversionError);
    expect(told.reason).toBe('spawn_unmapped');
    expect(told.cause).toBe(cause);
    expect(conversionErrorOf(new PreChannelError({ reason: 'incomplete' })).reason).toBe(
      'incomplete',
    );
  });

  it('is kept for a conversion error, and unexpected for anything else', () => {
    const own = new RunConversionError({ reason: 'too_large' });

    expect(conversionErrorOf(own)).toBe(own);
    expect(conversionErrorOf(new Error('/home/someone/file')).reason).toBe('unexpected');
    expect(conversionErrorOf('text').reason).toBe('unexpected');
  });
});

describe('reading the frames of a run stream', () => {
  const frame = (data: string) => `event: entry\nid: 0\ndata: ${data}\n\n`;

  it('counts a frame that is no entry and never keeps its text', () => {
    const read = readRunStream(`${asSse(entries)}${frame('{"seq":99}')}${frame('x')}`);

    expect(read.entries).toHaveLength(entries.length);
    expect(read.invalid).toBe(2);
    expect(JSON.stringify(read)).not.toContain('"x"');
  });

  it('does not read a last frame that was cut off', () => {
    const read = readRunStream(`${asSse(entries)}event: entry\ndata: {"seq":`);

    expect(read).toMatchObject({ invalid: 0 });
    expect(read.entries).toHaveLength(entries.length);
  });

  it('leaves out an event of a type the schema no longer knows, by its label', () => {
    const retired = frame(
      JSON.stringify({
        seq: entries.length,
        sessionId: 'session-main',
        kind: 'event',
        at: 1,
        event: { seq: 0, type: 'output_continuation' },
      }),
    );
    const read = readRunStream(`${asSse(entries)}${retired}`);

    expect(read.skipped).toEqual(['output_continuation']);
    expect(read.invalid).toBe(0);
  });
});
