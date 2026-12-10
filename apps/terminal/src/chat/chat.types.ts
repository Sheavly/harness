import type { AttachedEntry, EarlierCursors } from '@sheavly/client/attach/attach.types';
import type { RunStartCause } from '@sheavly/protocol/channel/channel.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import type { RunOutcome } from '@sheavly/protocol/session/session.types';
import type { RemoteConversation } from '../client/conversation.service.js';
import type { LinkFile } from '../changes/changes.types.js';
import type { ChatItem } from '../transcript/transcript.types.js';
import type { Renderer } from '../render/render.service.js';
import type { RunningTool } from '../render/render.types.js';
import type { Palette } from '../theme/theme.types.js';
import type { ChatAttachments } from './chat-attachments.service.js';
import type { OwedMessages } from './owed-messages.service.js';

/** What a chat needs to print about the file changes and failures its renderer has seen. */
export type Describer = {
  renderer: Renderer;
  palette: Palette;
  columns: () => number;
  linkFile: LinkFile;
};

/**
 * How a chat ends. `detach` leaves the conversation running on the backend (its run, tasks and
 * queued lines go on) and only ends this terminal's own part; `close` ends the conversation.
 */
export type Leave = 'detach' | 'close';

/**
 * The work a chat leaves going on the backend when it detaches: whether a main run goes, and how
 * many lines wait in the backend's queue.
 */
export type PendingWork = { running: boolean; queued: number };

/** How a page of the entries before what is held is read: `RemoteConversation.loadEarlier`, bound to its tree. */
export type EarlierLoader = (
  earlier: EarlierCursors,
) => Promise<{ entries: AttachedEntry[]; earlier: EarlierCursors }>;

/**
 * What the user typed at the chat prompt: one of the chat's commands (`/exit`, `/help`,
 * `/model [name]`), a message to send (trimmed, and running any skills it mentions), or nothing.
 */
export type ChatInput =
  | { kind: 'prompt'; text: string }
  /** `/exit` and `/quit`: leave the chat and keep the conversation going. */
  | { kind: 'exit' }
  /** `/close`: end the conversation. */
  | { kind: 'close' }
  /** `/stop`: stop the running prompt and keep the conversation. */
  | { kind: 'stop' }
  | { kind: 'help' }
  /** `/model` lists the models; `/model <name>` switches to one. */
  | { kind: 'model'; name: string | undefined }
  | { kind: 'effort'; name: string | undefined }
  /** `/changes` lists the files changed; `/changes <file or #n or all>` shows diffs. */
  | { kind: 'changes'; target: string | undefined }
  /** `/errors` lists the failed steps with more to say; `/errors #<n>` shows one in full. */
  | { kind: 'errors'; target: string | undefined }
  /** `/earlier` draws the next page of the history the replay left out. */
  | { kind: 'earlier' }
  /** `/output` lists the command and search output kept; `/output #<n>` shows one in full. */
  | { kind: 'output'; target: string | undefined }
  /** `/attach <path> [more paths]` stages files for the next message. */
  | { kind: 'attach'; paths: string[] }
  /** `/paste` stages the image or the files on the clipboard for the next message. */
  | { kind: 'paste' }
  /** `/attachments` lists the staged files. */
  | { kind: 'attachments' }
  /** `/detach [name]` takes off one staged file, or all of them. */
  | { kind: 'detach'; name: string | undefined }
  /** `/views` lists the panels; `/views <n>`, `/views <key>` or `/views <extension>/<key>` draws one. */
  | { kind: 'views'; target: string | undefined }
  /** A chat command typed with arguments it does not take: reported, never sent to the model. */
  | { kind: 'usage'; message: string }
  | { kind: 'empty' };

/**
 * What `/views` asks of a screen that draws views, as the text to print: the list of the panels
 * and one panel drawn (`target` is a number, a key or `<extension>/<key>`, as typed). A screen that
 * draws none passes no port, and the chat says so.
 */
export type ViewsPanels = { list: () => string; show: (target: string) => string };

/**
 * The prompt of the line chat, as the plain views need it: readline writes it to the terminal
 * itself, where nothing tracks it, so a block of a view printed while it shows would start after
 * its `› `. `showing` says whether a prompt is on the line the cursor is on, `clear` makes that
 * line free for a block and `restore` draws the prompt (and what was typed after it) again.
 */
export type PromptLine = { showing: () => boolean; clear: () => void; restore: () => void };

/**
 * The views of the plain line chat, which prints each one once when it is final: `panels` answer
 * `/views`, `commitLive` prints every view that is live (a run ended), and `close` prints them and
 * stops following. `showPromptOf` tells them where the prompt is, so a block never lands after it.
 * `abandon` ends all printing, what is live included: a forced quit has the process end at once.
 * The line chat calls them; it knows nothing of how the views are drawn.
 */
export type PlainViews = {
  panels: ViewsPanels;
  commitLive: () => void;
  close: () => void;
  showPromptOf: (prompt: PromptLine) => void;
  abandon: () => void;
};

/**
 * What the chat's commands that send a line, switch the model or list views need, as one: the
 * conversation, the files staged for the next message, the lines the backend owes an answer to,
 * and the panels of the screen (none on a screen that draws no views).
 */
export type CommandContext = {
  conversation: ChatConversation;
  attachments: ChatAttachments;
  owed: OwedMessages;
  panels: ViewsPanels | undefined;
};

/** What the chat needs of a conversation: a `RemoteConversation`, or a stand-in for a test. */
export type ChatConversation = Pick<
  RemoteConversation,
  'submit' | 'skills' | 'details' | 'useModel' | 'setQueue' | 'stop' | 'upload'
>;

/**
 * How a message ended: the main run's outcome from its `done`, or `failed` when the feed was
 * lost before one arrived. A stopped prompt is `interrupted`, never `completed`. The same
 * vocabulary as a run's, so a UI maps it once.
 */
export type TurnOutcome = RunOutcome;

/**
 * The main run going, as the transcript feed says it started: `prompt` for a line the user sent,
 * `wake` for one the backend started itself, with the message the run answers (a wake's is the
 * earlier prompt's), and whether the user asked to stop it.
 */
export type ChatRun = { cause: RunStartCause; messageId: MessageId; stopAsked: boolean };

/** The main run's `run_state` event, as the chat tells a UI. */
export type RunState = { state: 'working' | 'waiting'; groupedTasks: number };

/**
 * What a UI does around a replay of what happened while it was away: `begin` before the first
 * item (it turns off what must not happen for the past: the bell, a refresh at each run's end) and
 * `end` after the last (it turns them on and refreshes once). The replay is drawn between them
 * with no wait, so nothing else runs in it.
 */
export type Quiet = { begin: () => void; end: () => void };

/**
 * What a view of the transcript decides when `ItemHearing` has drawn an item: a run starts or
 * ends (its `done`), the tree tells of the queue, and the running tools or the model's thinking
 * change.
 */
export type HearingHooks = {
  onRunStart: (start: Extract<ChatItem, { type: 'run_started' }>) => void;
  onRunEnd: (outcome: TurnOutcome) => void;
  onNotice: (
    item: Extract<ChatItem, { type: 'queue_changed' | 'prompt_started' | 'prompt_refused' }>,
  ) => void;
  onRunState: (state: RunState) => void;
  onThinking: (thinking: boolean) => void;
  onTools: (tools: readonly RunningTool[]) => void;
};
