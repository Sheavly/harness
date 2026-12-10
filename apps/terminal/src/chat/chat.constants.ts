/** What `/help` prints. */
export const CHAT_HELP = `Type a message and press Enter to send it. The conversation keeps its history.
Keep typing while it works: what you send waits its turn.
When it asks to run a command, choose with the arrows or a number and press Enter; Esc skips it.
Ctrl+C stops the running prompt; pressed again with nothing running, it leaves the chat.
/stop stops the running prompt and keeps the conversation.
/model lists the models of your profile; /model <name> switches to one from the next prompt on.
/attach <path> [more paths] stages files for your next message (a path with spaces in quotes); /paste (or Ctrl+V) stages the
image or files on your clipboard, however large; /attachments lists them and /detach [name] takes one, or all, off.
A model that can't see images is said, and still gets them as a placeholder.
/effort shows reasoning effort; /effort low|medium|high|extreme sets it and remembers it for this model.
A long history is shown from its end only: /earlier draws the entries before what is shown, a page at a time.
File changes show as one collapsed line. /changes lists the files this chat changed; /changes <file>,
/changes #<n> or /changes all shows their diffs. A failed step with more to say than its first line
is collapsed too: /errors lists them and /errors #<n> shows one in full. A command shows its last
lines and a search its first matches under the step; /output lists the ones that were cut and
/output #<n> shows one in full. Ctrl+O expands the latest collapsed line, whether a change, a
failure or an output.
/views lists the panels extensions show; /views <n>, /views <key> or /views <extension>/<key>
draws one as it is now (/views <n> always works, a number that is no position is tried as a key).
Tab after / lists the skills (and these commands); type more to narrow them.
/<skill> anywhere in a message runs that skill with the message, e.g. "/git submit" or "review this /review".
/exit, /quit or Ctrl+D (on an empty line) leaves the chat: the conversation, its tasks and the lines
waiting keep going on the backend, and --resume <id> comes back to it.
/close ends the conversation and stops what it started.`;

/** What `/stop` says when it found a run to stop, one already stopping, or none. */
export const STOP_SAID = {
  stopped: '⏹ Stopping…',
  stopping: 'Already stopping.',
  idle: 'Nothing is running.',
} as const;

/** The width a diff is cut to where the terminal's isn't known (the plain line chat). */
export const LINE_COLUMNS = 80;

/** How many items of sub-agents' cards wait for the call that started them; the oldest give way. */
export const MAX_HELD_CARDS = 50;

/** How many cards' titles are remembered, for the label of a view anchored to one; the least recently heard give way. */
export const MAX_NODE_TITLES = 500;

/** How many tool calls the main agent has shown are remembered, so a card that comes late is drawn at once. */
export const MAX_SEEN_CALLS = 1000;

/** How many message ids the backend has finished with are remembered, for an answer that comes after its notice. */
export const MAX_RESOLVED_IDS = 64;

/** A line that is one of these ends the chat. */
export const EXIT_COMMANDS = ['/exit', '/quit'];

/** The error codes of writing to a terminal that is gone (a hangup, a closed pipe). */
export const GONE_TERMINAL_CODES = ['EPIPE', 'EIO', 'ERR_STREAM_DESTROYED'];

/** The chat's own commands, offered by Tab completion at the start of a line. */
export const CHAT_COMMANDS = [
  '/attach',
  '/attachments',
  '/changes',
  '/close',
  '/detach',
  '/earlier',
  '/effort',
  '/errors',
  '/exit',
  '/help',
  '/model',
  '/output',
  '/paste',
  '/quit',
  '/stop',
  '/views',
];

/** What `/views` says on a screen that draws no views (the classic screen, the plain line chat). */
export const NO_VIEWS_SAID = 'This screen shows no views.';
