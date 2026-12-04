import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { useCopyFolders } from '../../testing/restore-copies.fake.js';
import { compareStoredRestores } from '../compare-stored-restores.helper.js';
import { reportLines } from '../restore-compare.utils.js';

const { keptOnDisk } = useCopyFolders();

describe('comparing the two restores of a stored conversation', () => {
  it('finds them equal for a conversation the runtime kept, and reports counts and bytes only', async () => {
    const { workspace, id } = await keptOnDisk();
    const report = await compareStoredRestores({ workspace, id, env: {} });
    const printed = reportLines(report).join('\n');

    expect(report).toMatchObject({ result: 'equal', differing: [], withoutSessionIds: 0 });
    expect(report.counts).toMatchObject({ released: 2, lastTokens: 3, owed: 3 });
    // The channels are read at their ends and the stream whole: both were read, from real files.
    expect(report.streamBytesRead).toBeGreaterThan(0);
    expect(report.channelBytesRead).toBeGreaterThan(0);
    expect(printed).toContain('equal');
    // Nothing the conversation says is printed: not a prompt, a reply or a title.
    expect(['findings of', 'task of', 'first'].filter((text) => printed.includes(text))).toEqual(
      [],
    );
  });

  it('finds them equal for one the process left running', async () => {
    const { workspace, id } = await keptOnDisk({ crashed: true });

    expect(await compareStoredRestores({ workspace, id, env: {} })).toMatchObject({
      result: 'equal',
    });
  });

  it('refuses a folder under SHEAVLY_HOME, and the user’s own ~/.sheavly, before reading anything', async () => {
    const { workspace, id } = await keptOnDisk();
    const inside = path.join(workspace, 'inside');

    await mkdir(inside);

    await expect(
      compareStoredRestores({ workspace: inside, id, env: { SHEAVLY_HOME: workspace } }),
    ).rejects.toMatchObject({ reason: 'bad_request' });
    await expect(
      compareStoredRestores({ workspace, id, env: { SHEAVLY_HOME: workspace } }),
    ).rejects.toMatchObject({ reason: 'bad_request' });
  });
});
