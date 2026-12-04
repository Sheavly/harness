import type { MigrationResult, MigrationTally } from './migrate.types.js';

/** What a run came to: each result counted, the failures with their ids and reasons. */
export function tallyOf(params: {
  results: readonly MigrationResult[];
  interrupted: boolean;
}): MigrationTally {
  const { results, interrupted } = params;
  const failed: MigrationTally['failed'] = [];
  const counted = { migrated: 0, hadChannels: 0, nothingToMigrate: 0, live: 0 };

  for (const result of results) {
    if (result.kind === 'failed') failed.push({ id: result.id, reason: result.reason });
    else if (result.kind === 'migrated') counted.migrated += 1;
    else if (result.kind === 'has_channels') counted.hadChannels += 1;
    else if (result.kind === 'nothing_to_migrate') counted.nothingToMigrate += 1;
    else counted.live += 1;
  }

  return { ...counted, failed, interrupted };
}
