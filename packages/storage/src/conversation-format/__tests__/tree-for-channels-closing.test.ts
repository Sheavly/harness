import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { TreeForChannelsStep } from '@sheavly/runtime/format-steps/tree-for-channels/tree-for-channels-step.service';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { openChannelsWorld } from '../../testing/channels-world.fake.js';
import { closingSpy } from '../../testing/closing-spy.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';
import { conversationFilesOf } from '../conversation-files.helper.js';

const temp = useTempFolder('tree-for-channels-closing-');
const root = (name: string) => path.join(temp.path(), name);

useFixedClock();

type ChannelsWorld = Awaited<ReturnType<typeof openChannelsWorld>>;

/** The world's files, with the readers the step opens counted when they are closed. */
function watchedFiles(world: ChannelsWorld): { files: ConversationFiles; closed: number[] } {
  const files = conversationFilesOf({
    id: world.id,
    folder: world.folder,
    store: world.store,
  });
  const closed: number[] = [];
  const watched = <T>(source: AsyncIterable<T>): AsyncIterable<T> => {
    const place = closed.push(0) - 1;

    return closingSpy(source, () => {
      closed[place] = (closed[place] ?? 0) + 1;
    });
  };

  return {
    files: {
      ...files,
      streamForMigration: (reading) => watched(files.streamForMigration(reading)),
      readChannel: (channel) => watched(files.readChannel(channel)),
    },
    closed,
  };
}

describe('the tree step closes the readers it opens', () => {
  it('closes the stream it peeked at when the step applies', async () => {
    const world = await openChannelsWorld({ root: root('applies') });
    const { files, closed } = watchedFiles(world);

    expect(await new TreeForChannelsStep().applies(files)).toBe(true);
    expect(closed).toEqual([1]);
  });

  it('closes the stream it peeked at when the stream has no entry and the step does not apply', async () => {
    const world = await openChannelsWorld({ root: root('empty') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), '{"seq":0');

    const { files, closed } = watchedFiles(world);

    expect(await new TreeForChannelsStep().applies(files)).toBe(false);
    expect(closed).toEqual([1]);
  });

  it('closes the stream it peeked at when the first entry is damaged and the question throws', async () => {
    const world = await openChannelsWorld({ root: root('damaged') });

    await writeFile(path.join(world.folder, 'stream.jsonl'), 'not json\n{"seq":1}\n');

    const { files, closed } = watchedFiles(world);

    await expect(new TreeForChannelsStep().applies(files)).rejects.toThrow();
    expect(closed).toEqual([1]);
  });

  it('closes the tree channel it read when the check passes', async () => {
    const world = await openChannelsWorld({ root: root('verify') });

    await world.runner.makeCurrent(world.id);

    const { files, closed } = watchedFiles(world);

    expect(await new TreeForChannelsStep().verify(files)).toBe(true);
    expect(closed).toEqual([1]);
  });

  it('closes the tree channel it read when the check throws on a damaged channel', async () => {
    const world = await openChannelsWorld({ root: root('verify-damaged') });

    await world.runner.makeCurrent(world.id);
    await writeFile(path.join(world.folder, 'channels', 'tree.jsonl'), 'not json\n{"x":1}\n');

    const { files, closed } = watchedFiles(world);

    await expect(new TreeForChannelsStep().verify(files)).rejects.toThrow();
    expect(closed).toEqual([1]);
  });
});
