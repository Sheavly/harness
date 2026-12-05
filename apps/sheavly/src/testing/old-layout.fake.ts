import { glob, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { useFinderScenarios } from './finder-scenarios.fake.js';

type Scenarios = ReturnType<typeof useFinderScenarios>;

/** Where the server under the test's home keeps conversation `id`. */
async function folderOf(params: { scenarios: Scenarios; id: string }): Promise<string> {
  const { home } = params.scenarios.cli.folders();
  const pattern = path.join(home, 'profiles', '*', 'workspaces', '*', 'conversations', params.id);

  for await (const found of glob(pattern)) return found;

  throw new Error('the server kept the conversation nowhere under its home');
}

/**
 * Test-only: makes the stored conversations `ids` look as one stored before the channel layout:
 * the server is stopped (it caches what it has read of a conversation), each one's `channels/`
 * folder is removed from the test's own home, and a server is started again on the same home, so
 * it has never seen the folders without them. Returns the new server and its client's address.
 */
export async function restartWithoutChannels(params: {
  scenarios: Scenarios;
  server: Awaited<ReturnType<Scenarios['serverWithModel']>>['server'];
  ids: readonly string[];
  /** Conversations whose stream is also damaged, so building their channels fails. */
  damaged?: readonly string[];
}) {
  const { scenarios, server, ids, damaged = [] } = params;

  await server.stop('SIGTERM');

  for (const id of ids) {
    const folder = await folderOf({ scenarios, id });

    await rm(path.join(folder, 'channels'), { recursive: true, force: true });
    await writeOldStream({ folder, id });
  }

  for (const id of damaged) await corruptStream({ scenarios, id });

  return scenarios.cli.start({}, ['serve']);
}

/**
 * Gives the conversation in `folder` the stream a release before the channel layout left for a
 * chat that answered one prompt: its main session starting, going idle, running again and going
 * idle (the session is named by the conversation's id). Nothing writes a stream now.
 */
async function writeOldStream(params: { folder: string; id: string }): Promise<void> {
  const { folder, id } = params;
  const session = { id, rootId: id, depth: 1, title: 'Chat', startedAt: 1 };
  const update = (seq: number, type: string, state: string) => ({
    seq,
    at: seq + 1,
    sessionId: id,
    kind: 'update',
    update: {
      type,
      session:
        state === 'idle' ? { ...session, state, lastOutcome: 'completed' } : { ...session, state },
    },
  });
  const lines = [
    update(0, 'session_started', 'running'),
    update(1, 'session_idle', 'idle'),
    update(2, 'session_resumed', 'running'),
    update(3, 'session_idle', 'idle'),
  ];

  await writeFile(
    path.join(folder, 'stream.jsonl'),
    `${lines.map((line) => JSON.stringify(line)).join('\n')}\n`,
    { mode: 0o600 },
  );
}

/** Replaces the middle line of conversation `id`'s stream with text that is no JSON. */
async function corruptStream(params: { scenarios: Scenarios; id: string }): Promise<void> {
  const file = path.join(await folderOf(params), 'stream.jsonl');
  const lines = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '');
  const middle = Math.floor(lines.length / 2);

  lines[middle] = '{ this line is not json';
  await writeFile(file, `${lines.join('\n')}\n`);
}
