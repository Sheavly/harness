import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';

/** What the migration makes of one parsed line of a stream. */
export type MigrationLine =
  | { read: 'entry'; entry: LegacyStreamEntry }
  | { read: 'skipped'; label: string; seq: number | undefined }
  | { read: 'invalid' };
