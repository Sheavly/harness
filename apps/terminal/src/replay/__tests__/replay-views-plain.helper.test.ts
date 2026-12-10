import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { writeChannelFile, writeConversation } from '../testing/conversation.fake.js';
import { PLAIN_REPLAY_LINES } from '../testing/plain-replay.constants.js';
import { runReplay } from '../testing/replay-run.fake.js';
import { closeStep, withViews } from '../testing/views-channel.fake.js';

const temp = useTempFolders();

/** What the replay of the fixture conversation wrote before it drew views, which it writes still. */
const PLAIN_REPLAY = `${PLAIN_REPLAY_LINES.join('\n')}\n`;

/** A conversation folder whose `channels/views.jsonl` holds exactly `text`, or has none. */
async function conversationWithViewsFile(text: string | undefined): Promise<string> {
  const folder = await temp.make('replay');

  await writeConversation({ folder });

  if (text !== undefined) {
    await writeFile(path.join(folder, 'channels', 'views.jsonl'), text);
  }

  return folder;
}

describe('replaying a conversation that holds no view', () => {
  it('writes the conversation as before when there is no views channel', async () => {
    const { out, warned } = await runReplay({ folder: await conversationWithViewsFile(undefined) });

    expect(out).toBe(PLAIN_REPLAY);
    expect(warned).toBe('');
  });

  it('writes the conversation as before when the views channel only opens and closes', async () => {
    const folder = await conversationWithViewsFile(undefined);

    await writeChannelFile({
      folder,
      channel: 'views',
      entries: withViews({ steps: [closeStep] }).views ?? [],
    });

    const { out, warned } = await runReplay({ folder });

    expect(out).toBe(PLAIN_REPLAY);
    expect(warned).toBe('');
  });

  // The output is what the base code wrote; the warning is new: the views channel is read now.
  it('writes the conversation as before, and warns, when the views channel holds only invalid lines', async () => {
    const folder = await conversationWithViewsFile('not json\n{"x":1}\n[]\n');
    const { out, warned } = await runReplay({ folder });

    expect(out).toBe(PLAIN_REPLAY);
    expect(warned).toBe(
      '✗ channels/views.jsonl: 3 line(s) are not an entry of this channel and were skipped: line(s) 1, 2, 3\n',
    );
  });

  it('writes the conversation as before, and warns, when the last views line is cut off', async () => {
    const [opened] = withViews({ steps: [closeStep] }).views ?? [];
    const cut = `${JSON.stringify(opened)}\n{"channel":"views","cursor":"s1","ty`;
    const { out, warned } = await runReplay({ folder: await conversationWithViewsFile(cut) });

    expect(out).toBe(PLAIN_REPLAY);
    expect(warned).toBe(
      '✗ channels/views.jsonl: the last line is cut off (a write a crash interrupted); it was not read\n',
    );
  });
});
