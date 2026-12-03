import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ReplayNotFoundError, ReplayOptionError } from '../../../errors/replay.errors.js';
import { useTempFolders } from '../../../testing/temp-folders.fake.js';
import { writeConversation } from '../../testing/conversation.fake.js';
import { runReplay } from '../../testing/replay-run.fake.js';
import { asJsonl, asSse, fixtureEntries } from '../testing/stream.fake.js';

const temp = useTempFolders();

/** A folder with `files` in it and no channels: a conversation stored before them, or a run. */
async function folderWith(files: Record<string, string>): Promise<string> {
  const folder = await temp.make('replay');

  for (const [name, text] of Object.entries(files)) {
    await writeFile(path.join(folder, name), text);
  }

  return folder;
}

describe('a conversation with no channels', () => {
  it('replays its stream as it always did, after one line on warn saying the form is deprecated', async () => {
    const folder = await folderWith({ 'stream.jsonl': asJsonl(fixtureEntries()) });
    const { out, warned } = await runReplay({ folder });

    expect(out).toContain('sub-agent "Look around" [helper] started');
    expect(out).toContain('[completed · 4 events');
    expect(warned.trimEnd().split('\n')).toHaveLength(1);
    expect(warned).toContain(`sheavly chat --resume=${path.basename(folder)}`);
  });

  it('takes --session and --from as a seq, as before, and refuses --node, saying to use --session', async () => {
    const folder = await folderWith({ 'stream.jsonl': asJsonl(fixtureEntries()) });
    const { out } = await runReplay({
      folder,
      options: { session: 'helper', from: '7', json: true },
    });

    expect(out.trim().split('\n').length).toBeGreaterThan(0);
    await expect(runReplay({ folder, options: { node: 'a1' } })).rejects.toThrow(ReplayOptionError);
    await expect(runReplay({ folder, options: { node: 'a1' } })).rejects.toThrow(
      'use --session <id>',
    );
  });

  it('refuses a channel cursor for --from: it is a seq here', async () => {
    const folder = await folderWith({ 'stream.jsonl': asJsonl(fixtureEntries()) });

    await expect(runReplay({ folder, options: { from: 's3' } })).rejects.toThrow(
      'a seq, a whole number',
    );
  });

  it('summarizes the stream, as before', async () => {
    const folder = await folderWith({ 'stream.jsonl': asJsonl(fixtureEntries()) });
    const { out } = await runReplay({ folder, options: { summary: true } });

    expect(out).toContain('9 entries from a conversation, the run completed');
  });

  it('replays a workbook run from its sessions.sse, with no deprecation line: a run is not an old conversation', async () => {
    const folder = await folderWith({ 'sessions.sse': asSse(fixtureEntries()) });
    const { out, warned } = await runReplay({ folder });

    expect(out).toContain('[completed · 4 events');
    expect(warned).toBe('');
  });

  it('refuses a folder with neither channels nor a stream', async () => {
    const folder = await folderWith({});

    await expect(runReplay({ folder })).rejects.toThrow(ReplayNotFoundError);
  });
});

describe('a conversation with channels', () => {
  it('is read as channels whatever else it holds: its stream is still written beside them', async () => {
    const folder = await folderWith({ 'stream.jsonl': asJsonl(fixtureEntries()) });

    await writeConversation({ folder });

    const { out, warned } = await runReplay({ folder });

    expect(out).toContain('Looking.');
    expect(out).not.toContain('sub-agent "Look around" [helper]');
    expect(warned).toBe('');
  });
});
