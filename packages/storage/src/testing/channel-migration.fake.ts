import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { ChannelEntry, ChannelReplacement } from '@sheavly/core/store/store.types';
import { entryOf } from '@sheavly/testing/store/channel-entries.fake';
import { oldLog } from '@sheavly/testing/store/channel-migration-contract.fake';
import { ConversationChannels } from '../conversation-store/conversation-channels.service.js';
import { DEFAULT_CHANNEL_LIMITS } from '../conversation-store/conversation-store.constants.js';
import type {
  MigrationStep,
  MigrationStepHook,
} from '../conversation-store/channel-migration.types.js';

/** Test-only: the second channel's log before a migration: opened and one update. */
export const sideLog = (): ChannelEntry[] => [
  entryOf({ type: 'opened', cursor: 's0', channel: 't1' }),
  entryOf({ type: 'updated', cursor: 's1', channel: 't1' }),
];

/**
 * Test-only: a process serving the conversation in `folder`: new channels with nothing kept, as
 * after a restart.
 */
export function openConversation(params: {
  folder: string;
  limits?: Partial<typeof DEFAULT_CHANNEL_LIMITS>;
}): ConversationChannels {
  return new ConversationChannels({
    folder: params.folder,
    limits: { ...DEFAULT_CHANNEL_LIMITS, ...params.limits },
  });
}

/** Test-only: stores `main` (three entries) and `t1` (two) in the conversation. */
export async function seedChannels(channels: ConversationChannels): Promise<void> {
  for (const entry of oldLog()) await channels.logOf('main').append(entry);

  for (const entry of sideLog()) await channels.logOf('t1').append(entry);
}

/** Test-only: the entries of `channels`' channel `name`, from its live log. */
export async function liveEntries(params: {
  channels: ConversationChannels;
  name: string;
}): Promise<ChannelEntry[]> {
  const entries: ChannelEntry[] = [];

  for await (const each of params.channels.logOf(params.name).read()) entries.push(each);

  return entries;
}

/**
 * Test-only: what the next layer does to a log: all of it but the last entry (at least the first),
 * marked as the other form. Pure over the entries, one at a time.
 */
async function* shortened(entries: AsyncIterable<ChannelEntry>): AsyncGenerator<ChannelEntry> {
  let held: ChannelEntry | undefined;
  let yielded = false;

  for await (const entry of entries) {
    if (held) {
      yield { ...held, format: 'items' };
      yielded = true;
    }

    held = entry;
  }

  if (held && !yielded) yield { ...held, format: 'items' };
}

/**
 * Test-only: the replacement a caller computes for conversation `channels`, as the next layer does:
 * from the originals when a replacement is unfinished, else from the live logs of `main` and `t1`.
 */
export async function recomputed(channels: ConversationChannels): Promise<ChannelReplacement[]> {
  const migrations = channels.migrations();

  const begun = await migrations.pending();

  if (begun.length > 0) {
    return begun.toSorted().map((channel) => ({
      channel,
      entries: shortened(migrations.readOriginal(channel)),
    }));
  }

  return ['main', 't1'].map((channel) => ({
    channel,
    entries: shortened(channels.logOf(channel).read()),
  }));
}

/** Test-only: every file and folder under `folder`, by path inside it, with its mode and bytes. */
export async function snapshotOf(folder: string): Promise<Record<string, string>> {
  const found: Record<string, string> = {};
  const walk = async (current: string): Promise<void> => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name);
      const mode = ((await stat(file)).mode & 0o777).toString(8);

      if (entry.isDirectory()) {
        found[path.relative(folder, file)] = `folder ${mode}`;
        await walk(file);
      } else {
        found[path.relative(folder, file)] =
          `file ${mode} ${(await readFile(file)).toString('base64')}`;
      }
    }
  };

  await walk(folder);

  return found;
}

/** Test-only: the files (not folders) under `folder`, by path inside it, sorted. */
export async function filesOf(folder: string): Promise<string[]> {
  const snapshot = await snapshotOf(folder);

  return Object.keys(snapshot)
    .filter((name) => snapshot[name]?.startsWith('file'))
    .toSorted();
}

type StepAt = { step: MigrationStep; channel?: string | undefined };

function isAt(params: { reached: StepAt; wanted: StepAt }): boolean {
  const { reached, wanted } = params;

  return reached.step === wanted.step && (wanted.channel ?? reached.channel) === reached.channel;
}

/** Test-only: a hook that fails the step like a disk would, and no other. */
export function failAt(wanted: StepAt): MigrationStepHook {
  return (reached) => {
    if (isAt({ reached, wanted })) throw new Error('disk failed');
  };
}

/**
 * Test-only: a hook for a process that dies at `wanted`: it never settles, so nothing after the
 * step happens and nothing is cleaned up. `reached` settles when the process gets there.
 */
export function dieAt(wanted: StepAt): { step: MigrationStepHook; reached: Promise<void> } {
  let arrive = (): void => undefined;
  const reached = new Promise<void>((resolve) => {
    arrive = resolve;
  });

  return {
    reached,
    step: async (at) => {
      if (!isAt({ reached: at, wanted })) return;

      arrive();
      await new Promise<never>(() => undefined);
    },
  };
}
