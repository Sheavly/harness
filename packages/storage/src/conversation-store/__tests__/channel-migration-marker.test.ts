import { lstat, mkdir, readFile, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { filesOf, openConversation, seedChannels } from '../../testing/channel-migration.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { MAX_MARKER_BYTES } from '../conversation-store.constants.js';

const temp = useTempFolder('channel-migration-marker-');
const folder = () => path.join(temp.path(), 'conversation');
const markerFile = () => path.join(folder(), 'channels.migrating.json');
const keptOriginal = () => path.join(folder(), 'channels.before-items', 'main.jsonl');

const marker = (channels: string[]) => JSON.stringify({ version: 1, channels });

/** A conversation with its channels, and `text` as the marker a cut-short run left. */
async function conversationWithMarker(text: string) {
  const channels = openConversation({ folder: folder() });

  await seedChannels(channels);
  await writeFile(markerFile(), text);

  return channels;
}

const posix = describe.skipIf(process.platform === 'win32');

posix('a marker that is not a regular file', () => {
  it('is refused, and neither the link nor what it points to is touched', async () => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);

    const target = path.join(temp.path(), 'elsewhere.json');

    await writeFile(target, marker(['main']));
    await symlink(target, markerFile());

    await expect(channels.migrations().unfinished()).rejects.toMatchObject({
      name: 'StoreError',
      reason: 'failed',
    });
    expect((await lstat(markerFile())).isSymbolicLink()).toBe(true);
    expect(await readFile(target, 'utf8')).toBe(marker(['main']));
  });

  it('is refused when it is a link to nothing, and left in place', async () => {
    const channels = openConversation({ folder: folder() });

    await seedChannels(channels);
    await symlink(path.join(temp.path(), 'nowhere'), markerFile());

    await expect(channels.migrations().unfinished()).rejects.toMatchObject({ reason: 'failed' });
    expect((await lstat(markerFile())).isSymbolicLink()).toBe(true);
  });
});

describe('a marker that is too big', () => {
  it('is refused and not removed, even when no original was moved', async () => {
    const channels = await conversationWithMarker(' '.repeat(MAX_MARKER_BYTES + 1));

    await expect(channels.migrations().unfinished()).rejects.toMatchObject({
      name: 'StoreError',
      reason: 'failed',
    });
    expect((await stat(markerFile())).size).toBe(MAX_MARKER_BYTES + 1);
  });
});

describe('a marker that lists names a replacement never makes', () => {
  it.each([
    ['a name twice', ['main', 'main']],
    ['the tree channel', ['tree']],
    ['the usage channel', ['main', 'usage']],
  ])(
    'is unusable when it names %s, and removed when no original was moved',
    async (_name, names) => {
      const channels = await conversationWithMarker(marker(names));

      expect(await channels.migrations().unfinished()).toBe(false);
      expect(await filesOf(folder())).not.toContain('channels.migrating.json');
    },
  );

  it('is still an error when it is unusable and an original is kept', async () => {
    const channels = await conversationWithMarker(marker(['main', 'main']));

    await mkdir(path.dirname(keptOriginal()));
    await writeFile(keptOriginal(), '');

    await expect(channels.migrations().unfinished()).rejects.toMatchObject({ name: 'StoreError' });
    expect(await readFile(markerFile(), 'utf8')).toBe(marker(['main', 'main']));
  });
});

describe('a marker that is a regular file of node ids', () => {
  it('is trusted: the replacement is unfinished, for exactly its channels', async () => {
    const channels = await conversationWithMarker(marker(['main', 't1']));
    const migrations = channels.migrations();

    expect(await migrations.unfinished()).toBe(true);
    expect(await migrations.pending()).toEqual(['main', 't1']);
  });
});
