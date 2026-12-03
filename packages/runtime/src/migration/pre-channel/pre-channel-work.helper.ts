import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { PreChannelError } from '../../errors/pre-channel.errors.js';
import {
  byteCursor,
  closedEntry,
  lostEntry,
  openedWorkEntry,
} from '../../nodes/node-channel-entries.utils.js';
import { rewriteSpawnedAt } from '../migration.utils.js';
import type { OrderStamper } from './pre-channel-order.service.js';
import type { SpawnMaps } from './pre-channel-agent.types.js';
import type { WorkPlan } from './pre-channel.types.js';

/**
 * The `opened` entry of a command or a service: its command and description, `b0`, and the new
 * cursor of its parent's channel where it was spawned. No output is carried: the complete output
 * stays in the conversation's output store, which the entry's `outputLog` names.
 */
function openedWork(params: { node: WorkPlan; maps: SpawnMaps }): ChannelEntry {
  const { node, maps } = params;
  const opened = openedWorkEntry({ node: node.opened, task: node.first, at: node.firstAt });

  if (node.parent === undefined || node.spawnedAt === undefined) {
    throw new PreChannelError({ reason: 'spawn_unmapped', channel: node.id });
  }

  const map = maps.get(node.parent);
  const moved =
    map &&
    rewriteSpawnedAt({
      opened: { ...opened, spawnedAt: { channel: node.parent, cursor: node.spawnedAt } },
      map,
    });

  if (moved?.outcome !== 'rewritten') {
    throw new PreChannelError({ reason: 'spawn_unmapped', channel: node.id });
  }

  return moved.entry;
}

/**
 * The `closed` entry: the exit code and how the output ended, at the size the output reached (the
 * output log's bytes). A command or a service the stream never saw end is closed as `lost`, with no
 * exit code, at the size its output was last known to have.
 */
function closedWork(node: WorkPlan): ChannelEntry {
  const cursor = byteCursor(node.last.outputLog?.bytes ?? 0);

  if (node.lost) return lostEntry({ channel: node.id, cursor, at: node.closeAt });

  return closedEntry({ node: node.closed, at: node.closeAt, cursor, task: node.last });
}

/**
 * The channel of a command or a service: `opened` and `closed`, from the plan alone (it reads no
 * stream), each stamped where the stream began and ended the task. Its parent's channel must have
 * been read first, for the cursor it names.
 */
export function* workChannelEntries(params: {
  node: WorkPlan;
  maps: SpawnMaps;
  stamper: OrderStamper;
}): Generator<ChannelEntry> {
  const { node, maps, stamper } = params;

  yield stamper.stampAndAdvance({ entry: openedWork({ node, maps }), seq: node.firstSeq });
  yield stamper.stampAndAdvance({ entry: closedWork(node), seq: node.closeSeq });
}
