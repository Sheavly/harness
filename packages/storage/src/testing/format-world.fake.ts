import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect } from 'vitest';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import type { FormatStep } from '@sheavly/core/store/format.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { first } from '@sheavly/testing/store/channel-entries.fake';
import { indexOf } from '@sheavly/testing/store/store-contract.fake';
import { FORMAT_FILE } from '../conversation-format/format-version.constants.js';
import { FormatRunner } from '../conversation-format/format-runner.service.js';
import type {
  DetectionRule,
  FormatEvent,
  FormatHook,
  FormatProgress,
  ReadFolder,
} from '../conversation-format/format-upgrade.types.js';
import { UpgradingConversationStore } from '../conversation-format/upgrading-store.service.js';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';
import { snapshotOf } from './channel-migration.fake.js';
import { notesFile, notesRules } from './format-steps.fake.js';

/** Test-only: the refusal `run` ends in, which must be a `ConversationFormatError`. */
export async function refusalOf(run: Promise<unknown>): Promise<ConversationFormatError> {
  try {
    await run;
  } catch (caughtError) {
    if (caughtError instanceof ConversationFormatError) return caughtError;

    throw caughtError;
  }

  return expect.fail('it did not refuse');
}

/** The part of a world the refusal helpers use: the decorated store, the conversation and what it told. */
type RefusedWorld = {
  upgrading: UpgradingConversationStore;
  id: ConversationId;
  events: FormatEvent[];
};

/**
 * Test-only: asks the decorated store for the world's conversation `calls` times, says it is
 * refused as `not_current` every time and told once in the log, and gives back the refusal.
 */
export async function refusedOften(params: {
  world: RefusedWorld;
  calls?: number;
}): Promise<ConversationFormatError> {
  const { world, calls = 3 } = params;
  let refusal: ConversationFormatError | undefined;

  for (let call = 0; call < calls; call += 1) {
    refusal = await refusalOf(world.upgrading.channels(world.id));
    expect(refusal.format).toBe('not_current');
  }

  expect(world.events.filter(({ kind }) => kind === 'refused')).toHaveLength(1);

  return refusal ?? expect.fail('it was not asked');
}

/**
 * Test-only: runs `ask` (a call that makes the conversation in `folder` current), says it is
 * refused as `not_current` and that no file of the folder changed, and gives back the refusal.
 */
export async function refusedWritingNothing(params: {
  folder: string;
  ask: () => Promise<unknown>;
}): Promise<ConversationFormatError> {
  const before = await snapshotOf(params.folder);
  const refusal = await refusalOf(params.ask());

  expect(refusal.format).toBe('not_current');
  expect(await snapshotOf(params.folder)).toEqual(before);

  return refusal;
}

/** Test-only: a refused conversation is still listed and read by the decorated store, and deleted. */
export async function expectListedReadAndDeleted(world: RefusedWorld): Promise<void> {
  expect(await world.upgrading.list()).toHaveLength(1);
  expect(await world.upgrading.get(world.id)).toMatchObject({ id: world.id });

  await world.upgrading.delete(world.id);

  expect(await world.upgrading.list()).toEqual([]);
}

/** Test-only: the lines of the notes file in conversation folder `folder`, parsed. */
export async function notesIn(folder: string): Promise<unknown[]> {
  const text = await readFile(path.join(folder, notesFile()), 'utf8');

  return text
    .split('\n')
    .filter(Boolean)
    .map((line): unknown => JSON.parse(line));
}

/**
 * Test-only: puts `text` in the version file of the world's conversation, as a newer program or a
 * damaged disk leaves it, and gives back every file under the world's root as it is then: what a
 * refusal must leave byte for byte.
 */
export async function plantVersionFile(params: {
  world: { formatFile: string; conversations: string };
  text: string;
}): Promise<Record<string, string>> {
  await writeFile(params.world.formatFile, params.text);

  return snapshotOf(path.dirname(params.world.conversations));
}

/** Test-only: the lines the notes file holds before the test steps ran. */
export const plainNotes = () => [{ text: 'one' }, { text: 'two' }, { text: 'three' }];

/**
 * Test-only: conversation `id` kept in `store` (under `conversations`) in the form before the test
 * steps: an index and a notes file.
 */
export async function seedConversation(params: {
  store: FileConversationStore;
  conversations: string;
  id: ConversationId;
}): Promise<void> {
  const { store, conversations, id } = params;
  const folder = path.join(conversations, id);

  await store.writeIndex(indexOf(id, 1));
  await mkdir(folder, { recursive: true });
  await writeFile(
    path.join(folder, notesFile()),
    `${plainNotes()
      .map((line) => JSON.stringify(line))
      .join('\n')}\n`,
  );
}

/**
 * Test-only: a raw store on `root` with conversation `first` kept in it (an index and a notes file
 * in the form before the test steps), and a runner over `steps`. Each call is a process: a runner
 * and a store that have loaded nothing, over the same folder.
 */
export async function openFormatWorld(params: {
  root: string;
  steps: readonly FormatStep[];
  hook?: FormatHook;
  seed?: boolean;
  /** What places a conversation with no version file; the notes rules when not given. */
  rules?: readonly DetectionRule[];
  readFolder?: ReadFolder;
}) {
  const { root, steps, hook, seed = true, rules = notesRules(), readFolder } = params;
  const conversations = path.join(root, 'conversations');
  const folder = path.join(conversations, first);
  const store = new FileConversationStore({ folder: root, onProblem: () => undefined });
  const progress: FormatProgress[] = [];
  const runner = new FormatRunner({
    store,
    conversations,
    steps,
    rules,
    ...(readFolder && { readFolder }),
    ...(hook && { hook }),
    onProgress: (each) => progress.push(each),
  });

  if (seed) await seedConversation({ store, conversations, id: first });

  const events: FormatEvent[] = [];
  const upgrading = new UpgradingConversationStore({
    store,
    runner,
    onFormat: (event) => events.push(event),
  });

  return {
    id: first,
    store,
    runner,
    /** The decorated store over `store` and `runner`, and what it told its `onFormat`. */
    upgrading,
    events,
    progress,
    conversations,
    folder,
    formatFile: path.join(folder, FORMAT_FILE),
  };
}
