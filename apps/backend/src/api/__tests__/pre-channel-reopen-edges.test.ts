import { readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { attachChannels } from '@sheavly/client/attach/attach-channels.helper';
import { useReopenedPreChannel } from '../../testing/reopened-pre-channel.fake.js';

// What a reopen does when the conversation cannot be given its channels, and that the transcript of
// a migrated conversation is read by the same client code as a conversation kept with channels.

const reopening = useReopenedPreChannel();

/** The text a stored history holds that must reach no log. */
const PRIVATE = 'PRIVATE-STORED-TEXT';

describe('reopening a conversation whose history cannot be read for the migration', () => {
  /** An unopened conversation whose history is broken, and the backend that will open it. */
  async function unopenedWithBrokenHistory() {
    const { world, backend } = await reopening.unopened({ oldest: true });

    await writeFile(path.join(world.conversation, 'history.json'), `${PRIVATE} [`);

    return { world, backend };
  }

  it('is refused by the format chain, which cannot give it channels: storage_failed, and nothing is written', async () => {
    const { backend, world } = await unopenedWithBrokenHistory();
    const before = await readdir(world.conversation);
    const reopened = await backend.call(`/stored-conversations/${world.id}/reopen`, {
      method: 'POST',
    });
    const body = JSON.stringify(await reopened.json());

    expect(reopened.status).toBe(507);
    expect(body).toContain('storage_failed');
    expect(body).toContain('stays at format 0 and was not opened');
    expect(body).not.toContain(PRIVATE);
    expect((await readdir(world.conversation)).toSorted()).toEqual(before.toSorted());
  });

  it('is refused again at the next open, with the same answer, and the server log has a reason and no stored text', async () => {
    const { backend, world } = await unopenedWithBrokenHistory();
    const call = () => backend.call(`/stored-conversations/${world.id}/reopen`, { method: 'POST' });

    expect((await call()).status).toBe(507);
    expect((await call()).status).toBe(507);

    await vi.waitFor(() => expect(backend.logged.join('\n')).toContain('format_refused'));

    const logged = backend.logged.join('\n');

    // Told once for the two opens: a UI that polls a refused conversation must not flood the log.
    expect(logged.split('format_refused')).toHaveLength(2);
    expect(logged).not.toContain(PRIVATE);
    expect(logged).not.toContain('history.json');
  });
});

describe('the transcript of a migrated conversation, read by the client', () => {
  /** What a client reads of the earlier main agent's channel: the entry types and what is drawn. */
  async function readEarlier(
    world:
      | Awaited<ReturnType<typeof reopening.reopened>>
      | Awaited<ReturnType<typeof reopening.reopenedNative>>,
  ) {
    const attached = await attachChannels({
      client: world.backend.client,
      id: world.world.id,
      signal: new AbortController().signal,
    });
    const earlier = world.nodes.earlierMain?.id;
    const entries = attached.replay
      .map(({ entry }) => entry)
      .filter((entry) => entry.channel === earlier);

    return {
      types: new Set(entries.map((entry) => entry.type)),
      opened: entries[0],
      prompts: entries.flatMap((entry) =>
        entry.type === 'run_started' && entry.cause === 'prompt' ? [entry.text] : [],
      ),
      itemKinds: new Set(
        entries.flatMap((entry) => (entry.type === 'item' ? [entry.item.kind] : [])),
      ),
      earlierMainAgents: attached.earlierMainAgents,
    };
  }

  it('has the entries, the item form and the run starts a conversation kept with channels has', async () => {
    const migrated = await readEarlier(await reopening.reopened({ oldest: false }));
    const native = await readEarlier(await reopening.reopenedNative());

    expect(migrated.opened).toMatchObject({ type: 'opened', format: 1 });
    expect(native.opened).toMatchObject({ type: 'opened', format: 1 });
    expect(migrated.prompts).toEqual(native.prompts);
    expect(migrated.itemKinds).toEqual(native.itemKinds);
    // The one difference is the end of the main agent's channel: a conversation kept with channels
    // goes on in it (its main node is open when it is reopened), while a migrated one had its main
    // session ended by the release it was kept with, so its channel is closed and the reopened
    // conversation has a main node of its own.
    expect([...migrated.types].filter((type) => !native.types.has(type))).toEqual(['closed']);
    expect(migrated.earlierMainAgents).toBe(native.earlierMainAgents);
  });
});
