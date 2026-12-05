import { entryEventSchema } from '@sheavly/protocol/event/event.validator';
import { copiedItemRecord, copyOrUndefined, freezeAll } from './item-copy.utils.js';
import type { EventRecord, FeedRecord } from './sessions.types.js';

/**
 * `value` with every part that cannot be copied left out: an object loses the properties that fail,
 * an array the elements. Undefined when nothing of it can be kept, or when reading it throws (a
 * getter that throws, nesting past the engine's limit).
 */
function copyableParts(value: unknown): unknown {
  try {
    const whole = copyOrUndefined(value);

    if (whole !== undefined) return whole;

    if (Array.isArray(value)) return value.map(copyableParts).filter((part) => part !== undefined);

    if (typeof value !== 'object' || value === null) return undefined;

    const kept = Object.entries(value)
      .map(([key, part]) => [key, copyableParts(part)] as const)
      .filter(([, part]) => part !== undefined);

    return Object.fromEntries(kept);
  } catch (caughtError) {
    // An error here is the value's (a getter that throws, a stack overflow on deep nesting); a
    // thrown non-Error is not something reading it does, so it is not hidden.
    if (caughtError instanceof Error) return undefined;

    throw caughtError;
  }
}

/**
 * The event of `record` with the parts that cannot be copied left out, when what remains is still
 * an event; undefined when a part the event cannot do without was one of them.
 */
function degradedEvent(record: EventRecord): EventRecord | undefined {
  const parsed = entryEventSchema.safeParse(copyableParts(record.event));

  if (!parsed.success) return undefined;

  return freezeAll({ ...record, event: parsed.data });
}

/**
 * The frozen copy of `record` that every listener of the run feed is handed, so none can change
 * the run's own objects. An item record is degraded when it cannot be copied (`copiedItemRecord`).
 * An event that cannot be copied (a function or symbol inside a tool's artifacts or input, nesting
 * too deep) is degraded too, not failed: what cannot be copied is left out of it. Undefined only
 * for an event whose required part cannot be copied, which no listener then hears. Never throws.
 */
export function copiedForListeners(record: FeedRecord): FeedRecord | undefined {
  if ('item' in record) return copiedItemRecord(record);

  return copyOrUndefined(record) ?? degradedEvent(record);
}
