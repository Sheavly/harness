import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { collect, fakeFetchSequence } from '@sheavly/testing/fetch/fake-fetch.fake';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { testBackend } from '../../testing/backend.fake.js';
import { seedModel } from '../../testing/seed-model.fake.js';

const folders = useTempFolders({ prefix: 'default-title-', names: ['app'] });
const index = z.looseObject({ id: z.string(), title: z.string() });

/** Every stored conversation index under `home`, with where it is. */
async function indexesUnder(home: string) {
  const names = await readdir(home, { recursive: true });
  const files = names.filter((name) => path.basename(name) === 'index.json');

  return Promise.all(
    files.map(async (name) => {
      const file = path.join(home, name);

      return { file, entry: index.parse(JSON.parse(await readFile(file, 'utf8'))) };
    }),
  );
}

describe('the title the backend gives a conversation with no prompt', () => {
  it('is the one the host fills in from the history when the conversation is reopened', async () => {
    const home = path.join(folders.base, 'sheavly');
    const { fetch } = fakeFetchSequence({
      responses: [[{ type: 'response.output_text.delta', delta: 'ok' }]],
    });
    const first = testBackend({ home, workspace: folders.app, fetch });

    await seedModel({ backend: first });

    const id = await first.conversations.start();
    const backendDefault = first.conversations.list()[0]?.title ?? '';

    await collect((await first.conversations.send({ id, prompt: { text: 'Real prompt' } })).events);
    await first.conversations.closeAll();

    // As an older release stored it: the backend's own default title, no title source, and a
    // history with a prompt.
    for (const { file, entry } of await indexesUnder(home)) {
      const { titleSource: _kept, ...older } = entry;

      await writeFile(file, JSON.stringify({ ...older, title: backendDefault }));
    }

    const second = testBackend({ home, workspace: folders.app, fetch });

    await second.conversations.reopen(id);

    expect(backendDefault).not.toBe('Real prompt');
    expect(second.conversations.list()).toMatchObject([{ id, title: 'Real prompt' }]);
    expect(await second.conversations.listStored()).toMatchObject([{ id, title: 'Real prompt' }]);
    await second.conversations.closeAll();
  });
});
