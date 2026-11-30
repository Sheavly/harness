import type { EntryEvent } from '../event/event.types.js';

/**
 * A sequence cursor: `s` and the position of an entry in a channel that numbers its entries, 0, 1,
 * 2, … with no gaps. Written as text so a client keeps it whole and sends it back, never does
 * arithmetic on it, and so a cursor of the wrong kind for its channel can be told apart. At most
 * fifteen digits: below 2^53, so the number is exact when it is read back.
 */
export const SEQUENCE_CURSOR_PATTERN = /^s(?:0|[1-9]\d{0,14})$/;

/**
 * A byte cursor: `b` and the offset in bytes into the output of a command or a service. At most
 * fifteen digits, as a sequence cursor is.
 */
export const BYTE_CURSOR_PATTERN = /^b(?:0|[1-9]\d{0,14})$/;

/**
 * The loop events that are about the conversation and not about the agent that sent them, so they
 * stay on the tree channel (a storage failure, an extension's own event) and an agent's channel
 * never holds them. Every other loop event is the channel of the session that produced it
 * (`wire-model-mapping.md`).
 */
export const TREE_ONLY_EVENT_TYPES = [
  'storage_failed',
  'extension_event',
] as const satisfies readonly EntryEvent['type'][];

/**
 * The form of an agent's channel that stores one `item` entry for each completed item, in place of
 * the loop events the items replace (`format` on its `opened` entry). It is the only form a release
 * writes. A channel with no `format` is the earlier form, which older releases wrote and which
 * stores those events: a stored one is migrated when its conversation is reopened, or read as it
 * is when it cannot be. A release refuses a channel of any other form.
 */
export const ITEM_CHANNEL_FORMAT = 1;

/**
 * Why a run started, on an agent's channel: a user's `prompt` (sent directly or started from the
 * queue), or a `wake`, the run the host starts itself to deliver finished background work.
 */
export const RUN_START_CAUSES = ['prompt', 'wake'] as const;

/** The longest an entry's `type` may be: a name, as an extension's `<extension>.<name>` is. */
export const MAX_ENTRY_TYPE_CHARS = 128;

/**
 * The most characters of the call an `event_omitted` entry names may be, for its id and for its
 * tool name each. A tool call's id is the model backend's and its name the tool's, neither bounded
 * by the wire, so this keeps the entry far under `MAX_CHANNEL_ENTRY_CHARS`; an id longer than it is
 * not named at all, since a cut id would match another call.
 */
export const MAX_OMITTED_CALL_CHARS = 200;

/**
 * The most bytes of a command's or a service's output one `output` entry carries: 16 KiB of UTF-8.
 * Small enough that a client shows output as it comes and a slow one holds little for each frame,
 * and one read (`MAX_TAIL_BYTES`, the output store's read bound) is several of them. An entry is
 * not stored, so it is not held to `MAX_CHANNEL_ENTRY_CHARS`: a chunk of control characters is up to
 * six times its size as JSON, which a subscription counts against what a conversation may hold.
 */
export const MAX_OUTPUT_CHUNK_BYTES = 16_384;

/**
 * The most one entry of a channel may be as stored: its JSON, in characters. A node and an
 * extension's `data` (`MAX_EXTENSION_DATA_BYTES`, 16 KiB) fit with room to spare, and it is far
 * under the line a stored file can be read back (storage's `MAX_LINE_CHARS`, which a test pins), so
 * a store never keeps an entry it could not read. A store refuses a longer one; it never cuts it.
 */
export const MAX_CHANNEL_ENTRY_CHARS = 65_536;
