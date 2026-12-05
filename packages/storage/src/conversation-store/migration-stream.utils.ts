import { storedStreamEntrySchema } from '../legacy-effort/legacy-effort.validator.js';
import {
  OTHER_SKIPPED_LABEL,
  SKIPPED_LABEL_PATTERN,
  SKIPPED_WHEN_INVALID_EVENT_TYPES,
} from './conversation-store.constants.js';
import type { MigrationLine } from './migration-stream.types.js';

/** The `type` of the event a line holds, when it is an event entry whose event names a type. */
function eventTypeOf(json: unknown): string | undefined {
  if (typeof json !== 'object' || json === null) return undefined;
  if (!('kind' in json) || json.kind !== 'event' || !('event' in json)) return undefined;

  const { event } = json;

  if (typeof event !== 'object' || event === null || !('type' in event)) return undefined;

  return typeof event.type === 'string' ? event.type : undefined;
}

/**
 * Whether an invalid line is an event the migration may skip: its type is one the schema does not
 * know (the discriminator is what the schema refuses, at `event.type`), or one of
 * `SKIPPED_WHEN_INVALID_EVENT_TYPES`. A known type with a field that is wrong is neither: it is
 * judged as any entry is.
 */
function isSkippableEvent(params: {
  json: unknown;
  issues: readonly { path: readonly PropertyKey[] }[];
}): boolean {
  const type = eventTypeOf(params.json);

  if (type === undefined) return false;

  if (SKIPPED_WHEN_INVALID_EVENT_TYPES.includes(type)) return true;

  return params.issues.some(
    ({ path }) => path.length === 2 && path[0] === 'event' && path[1] === 'type',
  );
}

/**
 * One parsed line of a stream as the migration reads it: the entry when it is valid as the strict
 * reader of the stream reads it (older forms included), `skipped` when it is an event that leaves
 * no state to migrate, else `invalid`.
 */
export function migrationLineOf(json: unknown): MigrationLine {
  const parsed = storedStreamEntrySchema.safeParse(json);

  if (parsed.success) return { read: 'entry', entry: parsed.data };

  if (!isSkippableEvent({ json, issues: parsed.error.issues })) return { read: 'invalid' };

  return { read: 'skipped', label: skippedLabelOf(json), seq: seqOf(json) };
}

/**
 * What a skipped event is told to the migration as: its type when that is a plain identifier,
 * else `(other)`, so no text of a damaged stream is ever passed on.
 */
function skippedLabelOf(json: unknown): string {
  const type = eventTypeOf(json);

  return type !== undefined && SKIPPED_LABEL_PATTERN.test(type) ? type : OTHER_SKIPPED_LABEL;
}

/** The `seq` a skipped line carries when it is a whole number; none when it has no readable one. */
function seqOf(json: unknown): number | undefined {
  if (typeof json !== 'object' || json === null || !('seq' in json)) return undefined;

  return typeof json.seq === 'number' && Number.isInteger(json.seq) ? json.seq : undefined;
}
