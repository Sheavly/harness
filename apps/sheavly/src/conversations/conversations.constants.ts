export const CONVERSATIONS_NAME = 'conversations';

export const CONVERSATIONS_SUMMARY =
  'List, rename, resume, delete and migrate your stored conversations';

/** The subcommands, in the order the help lists them. */
export const CONVERSATION_ACTIONS = ['list', 'rename', 'resume', 'delete', 'migrate'] as const;

export const JSON_FLAG = '--json';
export const YES_FLAG = '--yes';

/** The fewest characters of a conversation's id that name it: a shorter prefix is refused. */
export const MIN_ID_PREFIX = 4;

/** How many characters of the id the list and the messages show. */
export const SHORT_ID_LENGTH = 8;

/** The widest a title is drawn in the list, ellipsis included; `--json` carries it whole. */
export const TITLE_COLUMN_MAX = 60;

/** The widest a user-typed word or a title is drawn inside a message. */
export const MESSAGE_TEXT_MAX = 80;

/** How many candidates an ambiguity message names before it says how many more there are. */
export const AMBIGUOUS_LISTED_MAX = 5;

/** What an id prefix is made of, once lowercased: the hex digits of a uuid and its dashes. */
export const ID_PREFIX_PATTERN = /^[0-9a-f-]+$/;

/** Runs of white space, which a one-line title draws as one space. */
export const WHITESPACE_RUN = /\s+/g;

/** A character that could steer a terminal or hide what it shows: controls and format characters. */
export const UNPRINTABLE_CHARACTER = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export const ELLIPSIS = '…';

/** The list's column headings: id, state, last active, title. */
export const LIST_HEADINGS: readonly string[] = ['ID', 'STATE', 'LAST ACTIVE', 'TITLE'];

export const EMPTY_LIST = 'no conversations';

/** What a conversation the server holds live is called in the list; any other is `stored`. */
export const RUNNING_STATE = 'running';
export const STORED_STATE = 'stored';

export const CONVERSATIONS_HELP = `Usage: sheavly conversations <command> [options]

Lists, renames, resumes, deletes and migrates the conversations your server holds, running or stored. It
works on the server BACKEND_URL names (with BACKEND_TOKEN), as \`sheavly chat\` does, and
otherwise on your running server (\`sheavly serve\`), found as \`sheavly chat\` finds it. With
BACKEND_URL set it never falls back to a server it finds.

Commands:
  list [--json]               Your conversations, newest first: id, state, last active, title
  rename <id> <title...>      Give a conversation, running or stored, a title of your own
  resume <id>                 Open the chat on it (\`sheavly chat --resume <id>\`)
  delete <id> [--yes]         Delete a stored conversation for good; asks first unless --yes
  migrate [<id>…] [--json]    Give conversations stored before the channel layout their channels

list prints the first 8 characters of each id, the state (\`running\`: live on the server, so a
chat you left with /exit can be found; \`stored\`: kept on disk), the local time of its last
activity and its title. With --json it prints an array of { id, title, state, workspace, profile,
startedAt, updatedAt } on one line, the whole title included and the times in milliseconds since
the epoch.

An <id> is the whole id or the start of it: at least 4 characters, matched against your
conversations without regard to case. A start that matches none, or more than one, is refused
and says which. \`rename\` joins the words after the id into the title, so quotes are optional.
\`rename\` works on a running and on a stored conversation; renaming a stored one does not change
its last activity.

\`delete\` is permanent. It asks \`[y/N]\` on a terminal, and without one it refuses unless you
pass --yes. Any answer but y or yes (or the end of the input) prints \`not deleted\` and exits 1. It refuses a running conversation and never closes one: resume it and type /close
first. Titles are your own text and are shown with control characters escaped.

\`migrate\` gives each stored conversation that has no channels yet its channels, and one that has
agent channels but no tree its tree (built from its old stream and the channels it has, which stay
as they are), one at a time, oldest first, so a Ctrl+C leaves the newest, the ones you are most
likely to resume, still to do. With ids it does only those. It only adds to the conversation's
\`channels\` folder: its last activity, title and files stay as they were, and a run that fails or
is stopped leaves nothing half done, so running it again retries. A running conversation is skipped. The first migration of a very long
conversation takes minutes; the command waits past the server's five-minute header limit. Progress
goes to stderr: on a terminal one line per conversation with a bar and percent (a spinner while the
server plans), otherwise a line at the start and at each 10%; \`--json\` shows none. The summary is on
stdout: \`Migrated 12, already had channels 2,600, nothing to migrate 20, skipped live 1, failed 2
(reasons: incomplete ×1, quota ×1)\`; with --json one object { migrated, hadChannels,
nothingToMigrate, live, failed: [{ id, reason }], interrupted }. Exit 1 when anything failed. The
first Ctrl+C lets the conversation in hand finish, prints the summary and exits 130; a second ends
the command at once (the server goes on migrating).

Every command answers --help with this text.
`;
