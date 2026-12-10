import {
  TREE_CHANNEL_NAME,
  USAGE_CHANNEL_NAME,
  VIEWS_CHANNEL_NAME,
} from '@sheavly/protocol/node/node.constants';

/** The channels that belong to the conversation and not to a node. */
export const OWN_CHANNELS: readonly string[] = [
  TREE_CHANNEL_NAME,
  USAGE_CHANNEL_NAME,
  VIEWS_CHANNEL_NAME,
];

/**
 * The file a workbook run keeps the entries of all its channels in, as they arrived: a run's
 * folder has this and no `channels/` folder (the workbook's `RUN_FILES.channels`, which a test pins
 * equal).
 */
export const RUN_LOG_FILE = 'channels.jsonl';

/** A conversation folder's channels: `channels/<channel>.jsonl` (`@sheavly/storage`'s `CHANNELS_FOLDER`). */
export const CHANNELS_FOLDER = 'channels';

/** A conversation folder's index: its id, title and status (`@sheavly/storage`'s `INDEX_FILE`). */
export const INDEX_FILE = 'index.json';

/** What a channel's log file name ends with (`@sheavly/storage`'s `CHANNEL_LOG_SUFFIX`). */
export const CHANNEL_LOG_SUFFIX = '.jsonl';

/** How many invalid line numbers a channel's report keeps; the count of them is always whole. */
export const MAX_REPORTED_INVALID_LINES = 100;

/**
 * How many channel files replay holds open at once. A conversation can have ~900 channels, which is
 * the edge of a 1024 `ulimit -n`, so a channel holds no file while it waits: each read of a chunk
 * opens the file, reads, and closes it, and at most this many reads are in flight.
 */
export const MAX_OPEN_FILES = 32;

/** Bytes of a channel file read at a time. */
export const CHUNK_BYTES = 64 * 1024;

/**
 * The longest channel line replay reads, in characters. An entry is at most 64 Ki characters
 * (`MAX_CHANNEL_ENTRY_CHARS` of the protocol), and the biggest line seen was about 64 KB; this
 * leaves room for escaping. A longer line is skipped without being held, and counted as invalid.
 */
export const MAX_CHANNEL_LINE_CHARS = 4 * 1024 * 1024;

/** The largest `index.json` replay reads for a title; real ones are a few kilobytes. */
export const MAX_INDEX_BYTES = 1024 * 1024;

/** The most digits of a cursor `--from` takes: 15 are always a safe integer, and no log has more. */
export const MAX_CURSOR_DIGITS = 15;

/** A channel cursor as `--from` takes it: `s` or `b`, then up to `MAX_CURSOR_DIGITS` digits. */
export const FROM_CURSOR = /^[sb]\d{1,15}$/;

/**
 * The most entries of the views channel replay reads. A conversation that wrote more (a hostile or
 * runaway file) has its views drawn as the first this many left them, and replay says so.
 */
export const MAX_REPLAY_VIEW_ENTRIES = 50_000;

/**
 * The most views replay draws: each is kept at its last state until it is drawn, whether the
 * conversation still held it at the end or removed it on the way (a conversation holds at most 256
 * at once, so the rest were removed). Views past it are counted and said, never drawn.
 */
export const MAX_REPLAY_VIEWS = 512;

/**
 * The most rows a `--step` replay draws for views. Each change draws up to 200 rows, so the entry
 * cap alone would allow millions of lines; once the budget is spent the changes after it are
 * counted and said in one line, never drawn.
 */
export const MAX_REPLAY_STEP_ROWS = 20_000;

/** The replay command's help text. */
export const REPLAY_USAGE = `Usage: npm run replay -- <conversation-folder|run> [options]

  <conversation-folder>  a conversation folder (it holds channels/), e.g. under ~/.sheavly;
                         a folder is a path: it has a / or starts with a dot (./last)
  <run>                  a workbook run: its id, its number, a unique start of its id, or "last";
                         a bare word is always a run, never a folder in the current directory
                         (a run's folder, which holds channels.jsonl, works as a path)

  --node <id>            only this node's channel (an id the tree holds, or tree, or usage),
                         drawn the way the chat draws that node's entries
  --from <cursor>        with --node: start at this entry of that channel (s40 for a channel of
                         entries, b120 for a command's output in bytes)
  --step                 draw each change of a view where it was written, not each view once at
                         its last state; with no --node or with --node views, and not with
                         --json, --summary or --from
  --json                 one JSON entry per line (each holds its channel) instead of the rendered
                         log; without --node, the entries of every channel in the order written
  --summary              what the conversation says about itself instead: its title, nodes, the
                         entries of each channel, and what is wrong (a cursor gap, a run with no
                         end, a cut-off last line, a line that is not an entry)

Without --node the log is what the chat shows: the tree, the views and the main agent's channels,
merged in the order they were written. A view is drawn once, where it first appeared, at its last
state, with "(updated N times)" when it changed. The log has no "N tools in parallel" line: a
channel stores each tool call once it has finished, not the batch it started in.

A workbook run holds the entries of all its channels in one file, channels.jsonl, in the order
they arrived: they are drawn in that order and --json writes them as they are, one per line.

A conversation with no channels/ folder is refused: migrate it with sheavly conversations migrate.
A run saved before channels.jsonl cannot be replayed any more.

Reads what is stored only: no backend, no model, no network, nothing written. Finding a run by id
reads the workbook's state.json and the names in workbook/runs/, and nothing else.`;

/** What makes a replay target a folder path rather than a run: a separator or a leading dot. */
export const FOLDER_PATH = /^\.|[/\\]/;
