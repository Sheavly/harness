/**
 * The most tool calls of one turn the transform holds while they wait for their result. A turn's
 * calls are released together, so this bounds the transform's memory by the model's own limit; a
 * call past it makes the oldest one waiting an interrupted item, as a crash does.
 */
export const MAX_PENDING_STARTS = 256;

/**
 * The most characters of the reason a failed migration keeps (a store's reason or an error's name):
 * what a store accepts of it, so a long name cannot make the record unwritable.
 */
export const MAX_FAILURE_REASON_CHARS = 128;

/**
 * The revision the record of unreadable channels is stamped with, and the only one this code
 * trusts: a record of another revision is read as if there were none. Bump it whenever the
 * transform, the reader of the earlier form or what counts as unreadable changes in a way that
 * could turn an unreadable channel readable or a failure into a success, so that what an earlier
 * release found unreadable is read again, since the channels themselves never change.
 */
export const UNREADABLE_RECORD_REVISION = 1;

/** Why the transform leaves out an entry or an item it could not place, counted in the result. */
export const DROP_REASONS = [
  /** A replaced event whose payload is not the one the loop sends. */
  'invalid_event',
  /** A stub of a result, task or start that names no call. */
  'unplaced_stub',
  /** A stub of a `text_delta`: the text is gone. */
  'text_stub',
  /** A stub of a `reasoning` event: the state is gone. */
  'reasoning_stub',
  /** An item the writer's fit rule refuses (`itemEntry` throws). */
  'item_refused',
] as const;

/** Why a cursor a child names is not in the map, counted in the result. */
export const UNMAPPED_REASONS = [
  /** Not a cursor at all. */
  'malformed',
  /** A byte cursor: it names a position of a command's or a service's channel. */
  'other_kind',
  /** A position past the channel's last entry. */
  'past_end',
] as const;

/** Why a log cannot be transformed. */
export const UNREADABLE_REASONS = [
  /** An entry that is not an object with a channel, a cursor, a time and a type. */
  'malformed_entry',
  /** An entry of another channel. */
  'wrong_channel',
  /** The first entry's cursor is not a position of a numbered channel. */
  'not_numbered',
  /** A cursor that is not the next position: a gap, a repeat or a step back. */
  'cursor_order',
  /** The first entry is not `opened`. */
  'not_opened',
  /** An `opened` entry that is not first, or an entry after `closed`. */
  'misplaced_boundary',
  /** The channel already names its form: there is nothing to transform. */
  'item_form',
] as const;
