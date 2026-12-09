import { isChannelIndexCache } from '../conversation-store/channel-cache.utils.js';
import { snapshotOf } from './channel-migration.fake.js';

/**
 * Test-only: every file and folder under `folder` (`snapshotOf`) but the channel readers' index
 * caches, which a first scan of a long channel writes from whichever path reads first: what a check
 * that a run "changes nothing" compares.
 */
export async function settledSnapshotOf(folder: string): Promise<Record<string, string>> {
  const all = await snapshotOf(folder);

  return Object.fromEntries(Object.entries(all).filter(([name]) => !isChannelIndexCache(name)));
}
