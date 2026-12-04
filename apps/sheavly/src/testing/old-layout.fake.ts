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
    await rm(path.join(await folderOf({ scenarios, id }), 'channels'), {
      recursive: true,
      force: true,
    });
  }

  for (const id of damaged) await corruptStream({ scenarios, id });

  return scenarios.cli.start({}, ['serve']);
}

/** Replaces the middle line of conversation `id`'s stream with text that is no JSON. */
async function corruptStream(params: { scenarios: Scenarios; id: string }): Promise<void> {
  const file = path.join(await folderOf(params), 'stream.jsonl');
  const lines = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '');
  const middle = Math.floor(lines.length / 2);

  lines[middle] = '{ this line is not json';
  await writeFile(file, `${lines.join('\n')}\n`);
}
