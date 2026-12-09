import { createHash } from 'node:crypto';
import { cp, mkdir, readdir, readFile } from 'node:fs/promises';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';

/** One frozen conversation: the form it is in (`version`), its name and its folder. */
type FrozenFixture = { version: number; name: string; folder: string };

const fixtureIndex = z.object({ id: conversationIdSchema });
const VERSION_FOLDER = /^v(\d+)$/;

/** Test-only: where the frozen conversations are: `__tests__/__fixtures__/v<n>/<name>/`, committed once. */
export const fixturesFolder = (): string =>
  path.join(import.meta.dirname, '../conversation-format/__tests__/__fixtures__');

/**
 * Test-only: the golden output committed for step `name` (`golden/<name>.json`): the channels the
 * step makes on its fixture, each with its entries, in the shape `channelShapeOf` reads them.
 */
export async function goldenShapeOf(name: string) {
  const text = await readFile(path.join(fixturesFolder(), 'golden', `${name}.json`), 'utf8');

  return z
    .array(z.object({ channel: z.string(), entries: z.array(z.unknown()) }))
    .parse(JSON.parse(text));
}

/**
 * Test-only: every fixture, oldest form first and by name, found by name: a fixture added is
 * found with no list to edit. Read at once, so a `describe.each` can take it.
 */
export function listFixtures(): FrozenFixture[] {
  const root = fixturesFolder();
  const versions = readdirSync(root)
    .map((name) => ({ name, match: VERSION_FOLDER.exec(name) }))
    .filter(({ match }) => match !== null)
    .map(({ name, match }) => ({ name, version: Number(match?.[1]) }))
    .toSorted((a, b) => a.version - b.version);

  return versions.flatMap(({ name: versionFolder, version }) =>
    readdirSync(path.join(root, versionFolder))
      .toSorted()
      .map((name) => ({ version, name, folder: path.join(root, versionFolder, name) })),
  );
}

/**
 * Test-only: copies `fixture` into `root` as a workspace's conversation (`<root>/conversations/<id>/`,
 * the id its own `index.json` says), as a process that never saw it before finds it. The fixture is
 * never touched: it is copied, and the copy is what a test runs.
 */
export async function placeFixture(params: {
  fixture: FrozenFixture;
  root: string;
}): Promise<{ id: ConversationId; folder: string; conversations: string }> {
  const { fixture, root } = params;
  const { id } = fixtureIndex.parse(
    JSON.parse(await readFile(path.join(fixture.folder, 'index.json'), 'utf8')),
  );
  const conversations = path.join(root, 'conversations');
  const folder = path.join(conversations, id);

  await mkdir(conversations, { recursive: true });
  await cp(fixture.folder, folder, { recursive: true });

  return { id, folder, conversations };
}

/** Test-only: a hash of every file of `folder` (its path and bytes, in a fixed order), to pin a fixture. */
export async function hashOfFolder(folder: string): Promise<string> {
  const hash = createHash('sha256');
  const names = (await readdir(folder, { recursive: true, withFileTypes: true }))
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)))
    .toSorted();

  for (const name of names) {
    hash.update(`${name}\0`);
    hash.update(await readFile(path.join(folder, name)));
    hash.update('\0');
  }

  return hash.digest('hex');
}
