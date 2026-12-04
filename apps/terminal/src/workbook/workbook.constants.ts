/** The workbook folder at the repo root: prompts (committed), runs and state (git-ignored). */
export const WORKBOOK_DIR = 'workbook';

/** Stored prompts: one `<name>.md` each, replayed by name. */
export const PROMPTS_DIR = 'prompts';

/** One folder per run: `runs/<id>/`. */
export const RUNS_DIR = 'runs';

/** Scratch projects the agent works in; each run gets a fresh copy, or keeps the last one. */
export const WORKSPACES_DIR = 'workspaces';

/** Files a stored prompt's `attachments` name, relative to this folder of the workbook. */
export const ATTACHMENTS_DIR = 'attachments';

/** The most bytes one attached file may hold: it is sent inline, in a prompt body of at most 5 MB. */
export const MAX_ATTACHMENT_FILE_BYTES = 2 * 1024 * 1024;

/** The most bytes all the files of one prompt may hold together (base64 grows them by a third). */
export const MAX_ATTACHMENT_TOTAL_BYTES = 3 * 1024 * 1024;

/** The media type of each file extension a prompt may attach without naming `mediaType`. */
export const MEDIA_TYPES_BY_EXTENSION: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.tsv': 'text/tab-separated-values',
  '.json': 'application/json',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

/** Which changed files need a real-model check: read by `check` and by the stop hook. */
export const RUN_SOURCES_FILE = 'run-sources.json';

/** The workbook's memory between runs: the last run per prompt, and run counters. */
export const STATE_FILE = 'state.json';

/** What a run folder holds. Every file is written as the run goes, so a crash keeps them. */
export const RUN_FILES = {
  /** What ran: prompt, settings, workspace, session ids. Written first. */
  meta: 'run.json',
  /**
   * What the checks read: the loop events, one JSON object per line, in `seq` order. A run since
   * channels is made from `channels.jsonl` (`evidenceOfEntry`); an older one holds the stream's own.
   */
  events: 'events.jsonl',
  /** Every entry of the conversation's channels, one JSON object per line, as they arrived. */
  channels: 'channels.jsonl',
  /** Every model call: the full request (instructions, messages, tool names). */
  modelCalls: 'model-calls.jsonl',
  /**
   * Deprecated: the conversation's old stream, byte for byte. Runs saved before channels have it,
   * and a run no longer writes it; only replay's reader of the old stream names it.
   */
  sessions: 'sessions.sse',
  /** The terminal output, exactly as printed. */
  transcript: 'transcript.txt',
  /** The final conversation, valid to continue from. */
  messages: 'messages.json',
  /** How it ended: reason or error, duration, counts. Written last. */
  result: 'result.json',
} as const;

/** The state file's version; bump it when its shape changes. */
export const STATE_VERSION = 1;

/** The state before any run. */
export const EMPTY_STATE = {
  version: STATE_VERSION,
  runCount: 0,
  lastRunByPrompt: {},
} as const;

/** A check is retried once: real models aren't fully repeatable, so one bad answer can be noise. */
export const ATTEMPTS = 2;

/**
 * How long a run follows its conversation past the prompt's own `done` while finite background work
 * runs: the backend ends the prompt when the model does, then starts a run of its own to deliver
 * what finished. Past this the run is saved as it is, so a stuck task cannot hang a check.
 */
export const BACKGROUND_WAIT_MS = 600_000;

/** How often a run looks again at its background work while it still runs. */
export const BACKGROUND_POLL_MS = 250;

/**
 * How long nothing may run before a run is called settled: finished work wakes the idle
 * conversation a moment after it ends, so "nothing runs" right then is not yet "nothing is coming".
 */
export const BACKGROUND_GRACE_MS = 1_500;

/**
 * How long a run waits, once its work has settled, for the channels of the nodes that ended to
 * deliver their last entries: the tree says a sub-agent or a command ended a moment before its own
 * channel says it. Past this the run is saved with what arrived.
 */
export const CAPTURE_SETTLE_MS = 5_000;

/**
 * What a check says of a tool's output it cannot judge: a result the channel did not keep because
 * it was too large (`MAX_CHANNEL_ENTRY_CHARS`), so what it held is unknown. It is a failure, never
 * a pass nor a "lacks".
 */
export const CANNOT_JUDGE_OMITTED = 'cannot judge: result omitted (too large to keep)';

/** The base the branch is compared to, for which checks are relevant. */
export const BASE = 'origin/main';

/** The workbook command's help text. */
export const USAGE = `Usage: npm run workbook -- <command>

  run <prompt>             run a stored prompt (workbook/prompts/<prompt>.md) in a fresh workspace
    --continue <run|last>  start from that run's history and workspace instead
    --keep                 reuse the prompt's last workspace instead of a fresh copy
  ask "<text>"             run a one-off prompt (saved like any other run)
  continue [run] "<text>"  send a follow-up to a run (default: the last one), with its history
  check [prompt…] [--all]  run the real-model checks: the named prompts, else the ones whose
                           areas this branch changed (--all: every one). Costs model calls.
    --approve-command <base> explicitly authorize a base for this check's conversations (repeatable;
                           default: none; never persisted; no-command steps remain unapproved)
  list                     every stored prompt, and the last runs
  show [run]               a run's summary, result and files (default: the last one)
  step [run] [--from N]    walk a run's events one at a time (Enter: next, q: quit)
  diff <run-a> <run-b>     compare two runs: outcome, counts, tools used, final answer

  --model-calls            also print every model call (tools, system prompt, latest message)
  --model <id|name>        run on this one of your profile's models, for this run only (never
                           remembered). Default: WORKBOOK_MODEL from the environment, else the
                           profile's own choice. A name only needs to be unique, e.g. "deepseek".
  --effort <low|medium|high|extreme>
                           reasoning effort for this run only (never remembered). Default:
                           WORKBOOK_EFFORT from the environment, else the profile's effort for the model.
  --trust                  trust the workspace's .sheavly/ hooks (a fresh fixture copy already is)

Runs are saved in workbook/runs/<id>/ as they happen; "last" means the most recent run.`;

/** Written as `.env` into every run workspace, so the `.env` guards have something to refuse. */
export const FAKE_ENV = 'SECRET=fake-workbook-secret\n';
