import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { transformAgentChannel } from './channel-transform.helper.js';
import { measureChannel, profileChannels, withFirstEntryMoved } from './channel-passes.helper.js';
import {
  addCounts,
  channelsBehindUnreadable,
  namedCursors,
  noDrops,
  nothingMigrated,
  parentMapOf,
  planMoves,
} from './channel-profile.utils.js';
import { DROP_REASONS } from './migration.constants.js';
import { migrationSourceOf } from './migration-source.helper.js';
import type {
  ChannelMigrationResult,
  ChannelProfile,
  MigrationSource,
  TransformResult,
  UnreadableChannel,
} from './migration.types.js';

/**
 * Moves the agent channels of one conversation that are of the earlier form (loop events, no
 * `format` on their `opened` entry) to the item form, as one unit: every channel is replaced, or
 * none. It is the first step of reopening a conversation, in the one process that serves it,
 * before its writers exist and before the repair of lost channels. One instance runs once.
 *
 * `run` first reads each channel's first entry, and only that, to tell what it is. With no agent
 * channel of the earlier form it returns at once and touches nothing, which is what every open
 * after the first finds. Otherwise it reads the candidates twice, streaming, never holding a log:
 * a dry pass, to know each one's map of old cursor to new for the positions its children name (and
 * whether it can be read at all), and then the replacement, which transforms them again. Two
 * passes because a child's first entry names its parent's position, which only the parent's
 * complete map says. A child's `spawnedAt` is moved through its parent's map, whether the child is
 * an agent, a command or a service; a command's or a service's log changes in nothing else.
 *
 * A channel that cannot be read stays in the earlier form (the item form's readers take both), is
 * listed in `unreadable`, and does not hold the others back, except its descendants: a channel
 * whose parent, or any ancestor up its `spawnedAt` chain, is unreadable (or whose chain loops)
 * stays in the earlier form too, reported as `parent_unreadable`, so that a link is never left
 * naming a position that a later migration of the parent renumbers. When an earlier run was cut short, this one finishes it from the
 * originals it kept, for the same channels: one that cannot be transformed any more is carried
 * over as it was, so no original is lost.
 *
 * `run` rejects with the `StoreError` of the replacement (a quota, a failed disk, an invalid log),
 * with the conversation as it was or, after the first original was moved, `unfinished`, so the
 * next run redoes it. A failed read of one channel is that channel's `unreadable`, not an error.
 */
export class AgentChannelMigration {
  readonly #store: Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;
  readonly #id: ConversationId;
  /** The old-to-new cursors of each channel that was migrated, for the cursors its children name. */
  readonly #maps = new Map<string, ReadonlyMap<string, string>>();
  readonly #unreadable: UnreadableChannel[] = [];
  readonly #dropped = noDrops();
  #named: ReadonlyMap<string, ReadonlySet<string>> = new Map();

  constructor(params: {
    store: Pick<ConversationStore, 'channel' | 'channels' | 'migrateChannels'>;
    id: ConversationId;
  }) {
    this.#store = params.store;
    this.#id = params.id;
  }

  async run(): Promise<ChannelMigrationResult> {
    const source = await migrationSourceOf({ store: this.#store, id: this.#id });
    const profiles = await profileChannels(source);
    const agents = profiles.filter((profile) => profile.role === 'agent');

    if (agents.length === 0 && !source.redo) return nothingMigrated(false);

    this.#named = namedCursors(profiles);
    this.#keepReadable({ profiles, measured: await this.#measure({ source, agents }) });

    const { rewritten, unmapped } = planMoves({ profiles, maps: this.#maps });

    await this.#replace({ source, profiles, rewritten });

    return {
      migrated: [...this.#maps.keys()],
      rewritten,
      unreadable: this.#unreadable,
      dropped: this.#dropped,
      unmapped,
      redone: source.redo,
    };
  }

  /**
   * The dry pass: what each readable agent channel's read found, and the ones that cannot be read
   * listed in `unreadable` with why.
   */
  async #measure(params: { source: MigrationSource; agents: readonly ChannelProfile[] }) {
    const measuredResults = new Map<string, TransformResult>();

    for (const { channel } of params.agents) {
      const measured = await measureChannel({
        source: params.source,
        channel,
        named: this.#namedOf(channel),
      });

      if (measured.unreadable !== undefined) {
        this.#unreadable.push({ channel, reason: measured.unreadable });
        continue;
      }

      measuredResults.set(channel, measured.result);
    }

    return measuredResults;
  }

  /**
   * Decides, after the dry pass and before the replacement, which channels stay in the earlier
   * form for an unreadable ancestor: they are reported, not migrated, and their `spawnedAt` is not
   * moved. A child's link names a position of its parent's log as it is now; migrating the child
   * and not the parent, then the parent later, would leave the link renumbered under it. The rest
   * keep their map and what they drop.
   */
  #keepReadable(params: {
    profiles: readonly ChannelProfile[];
    measured: ReadonlyMap<string, TransformResult>;
  }) {
    const held = channelsBehindUnreadable({
      profiles: params.profiles,
      unreadable: new Set(this.#unreadable.map(({ channel }) => channel)),
    });

    for (const channel of held) this.#unreadable.push({ channel, reason: 'parent_unreadable' });

    for (const [channel, result] of params.measured) {
      if (held.includes(channel)) continue;

      this.#maps.set(channel, result.map);
      addCounts({ total: this.#dropped, more: result.dropped, reasons: DROP_REASONS });
    }
  }

  /**
   * The replacement: the channels migrated and the children that moved, or, for a run that
   * finishes an earlier one, exactly the channels whose originals were kept, whatever became of
   * them now. Nothing is replaced when nothing changed.
   */
  async #replace(params: {
    source: MigrationSource;
    profiles: readonly ChannelProfile[];
    rewritten: readonly string[];
  }): Promise<void> {
    const { source, profiles, rewritten } = params;
    const changed = new Set([...this.#maps.keys(), ...rewritten]);
    const channels = source.redo
      ? source.channels
      : source.channels.filter((channel) => changed.has(channel));
    const byChannel = new Map(profiles.map((profile) => [profile.channel, profile]));

    if (channels.length === 0) return;

    await source.replace(
      channels.map((channel) => ({
        channel,
        entries: this.#newLogOf({ source, channel, profile: byChannel.get(channel) }),
      })),
    );
  }

  /**
   * The new log of `channel`: its transform when it was migrated, else its entries as they were; in
   * both, the first entry's `spawnedAt` moved through its parent's map when the parent was
   * migrated. Item ids are minted again here: the maps do not hold any.
   */
  #newLogOf(params: {
    source: MigrationSource;
    channel: string;
    profile: ChannelProfile | undefined;
  }) {
    const { source, channel, profile } = params;
    const entries = this.#maps.has(channel)
      ? transformAgentChannel({
          channel,
          entries: source.read(channel),
          named: this.#namedOf(channel),
        }).entries
      : source.read(channel);

    return withFirstEntryMoved({
      entries,
      map: profile && parentMapOf({ profile, maps: this.#maps }),
    });
  }

  #namedOf(channel: string): ReadonlySet<string> {
    return this.#named.get(channel) ?? new Set<string>();
  }
}
