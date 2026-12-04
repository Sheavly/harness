import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { useTempFolders } from '../../testing/temp-folders.fake.js';
import { conversationChannels, writeChannelFile } from '../testing/conversation.fake.js';
import { liveText } from '../testing/live-attach.fake.js';
import { runReplay } from '../testing/replay-run.fake.js';

const temp = useTempFolders();

/** What a terminal must never get as it is: a title change, a screen clear and a bidi override. */
const hostile = (marker: string) => `${marker}\u001b]0;pwned\u0007\u001b[2J\u202e`;

/** The fields a stored text can hold these in, and what each one is called in the log. */
const FIELDS = [
  ['Looking.', 'reply'],
  ['step 2', 'toolcommand'],
  ['permission denied', 'toolfailure'],
  ['model fell over', 'runerror'],
  ['all synced', 'extensiontext'],
  ['Step 3', 'tooltitle'],
] as const;

const channelsSchema = z.record(z.string(), z.array(z.looseObject({})));

/** The channels `json` holds, by name. */
function channelsOf(json: string) {
  const value: unknown = JSON.parse(json);

  return channelsSchema.parse(value);
}

/** A conversation folder holding `channels`. */
async function folderOf(channels: ReturnType<typeof channelsOf>): Promise<string> {
  const folder = await temp.make('replay');

  for (const [channel, entries] of Object.entries(channels)) {
    await writeChannelFile({ folder, channel, entries });
  }

  return folder;
}

/** The fixture's channels with each of `FIELDS`' text, and the result of a tool and a command, made hostile. */
function hostileChannels() {
  // The text as it stands inside a JSON string.
  const inJson = (marker: string) => JSON.stringify(hostile(marker)).slice(1, -1);
  const swap = (params: { from: string; to: string }) => (json: string) =>
    json.replaceAll(params.from, params.to);
  const edits = [
    ...FIELDS.map(([from, marker]) => swap({ from, to: inJson(marker) })),
    swap({ from: '"content":"ok"', to: `"content":"${inJson('toolresult')}"` }),
    swap({ from: '"command":"make"', to: `"command":"${inJson('taskcommand')}"` }),
  ];
  const json = edits.reduce((text, edit) => edit(text), JSON.stringify(conversationChannels()));

  return channelsOf(json);
}

describe('what a stored text holds, in replay and in the chat’s live attach', () => {
  it('is drawn the same by both, and neither lets a terminal sequence through', async () => {
    const channels = hostileChannels();
    const { out, warned } = await runReplay({ folder: await folderOf(channels) });
    const live = await liveText({ channels });

    expect(warned).toBe('');
    expect(out).toBe(live);

    for (const text of [out, live]) {
      for (const raw of ['\u001b', '\u0007', '\u202e']) expect(text).not.toContain(raw);

      // Each field the log shows was drawn, with its escapes shown as text or taken out: a tool's
      // result and a task's command are not drawn in full, so only the equality above holds them.
      for (const [, marker] of FIELDS) expect(text, marker).toContain(marker);

      expect(text).toContain('reply\\u001b]0;pwned\\u0007\\u001b[2J\\u202e');
    }
  });

  it('refuses a title with a control character at its boundary, in replay as in the live attach', async () => {
    const parsed = channelsOf(
      JSON.stringify(conversationChannels()).replaceAll('"Helper"', '"\\u001b[2JHelper"'),
    );
    const { out, warned } = await runReplay({ folder: await folderOf(parsed) });

    // Replay counts the lines that are not an entry, and draws none of them; the live attach's
    // parse of the same frames throws.
    expect(warned).toContain('are not an entry of this channel');
    expect(out).not.toContain('\u001b');
    await expect(liveText({ channels: parsed })).rejects.toThrow();
  });
});
