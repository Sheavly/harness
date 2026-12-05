import type { StreamEntry } from '@sheavly/protocol/stream/stream.types';

/** What the migration makes of one parsed line of a stream. */
export type MigrationLine =
  | { read: 'entry'; entry: StreamEntry }
  | { read: 'skipped'; label: string; seq: number | undefined }
  | { read: 'invalid' };
