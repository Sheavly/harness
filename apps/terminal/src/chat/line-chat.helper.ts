import { createInterface } from 'node:readline/promises';
import { stripVTControlCharacters } from 'node:util';
import type { ConversationDetails } from '@sheavly/protocol/server/server.types';
import { ChatSession } from './chat-session.service.js';
import type { Leave, PendingWork } from './chat.types.js';
import { completeChatLine } from './chat.utils.js';
import { followAttached } from './follow-attached.helper.js';
import { followTranscript } from './follow-transcript.helper.js';
import type { RemoteConversation } from '../client/conversation.service.js';
import { interruptOnCtrlC } from '../interrupt/interrupt.helper.js';
import type { Renderer } from '../render/render.service.js';

/**
 * Runs the chat as lines in and lines out, for input that is not a terminal (piped, scripted) and
 * for a terminal that cannot run the screen. Approvals are not answered here: a command that
 * needs one is refused and the model told, as there is no one to ask.
 *
 * Returns how the user left. `detach` (the conversation goes on, its run included, and nothing
 * waits for it): `/exit`, `/quit`, Ctrl+D typed at a terminal, or Ctrl+C at the input line.
 * `close`: `/close`, or input that simply ends (a pipe closing), which first waits until every
 * line the backend accepted has run, as a script's conversation is throwaway.
 */
export async function runLineChat(params: {
  conversation: RemoteConversation;
  details: ConversationDetails;
  renderer: Renderer;
  write: (text: string) => void;
  firstPrompt: string | undefined;
  /** The conversation was resumed: what it holds is written first. */
  resumed?: boolean;
  /** Leaves the chat when a second, deliberate Ctrl+C asks to force quit, before the process exits. */
  forceQuit: () => Promise<void>;
  /** Exits the process after `forceQuit`; the process's own unless a test stands in. */
  exit?: (code: number) => void;
  /** Aborting it ends the chat's subscriptions, as a signal that detaches the chat does. */
  signal?: AbortSignal;
  /**
   * Whether a person types at this chat, that is whether stdin is a terminal. Decided from stdin
   * and not from readline, whose own terminal flag follows stdout: input that ends is a typed
   * Ctrl+D only when a person typed it, and a closed pipe otherwise.
   */
  typed: boolean;
  /** Given how to read the work the chat would leave going, for the line that says it detached. */
  track: (pending: () => PendingWork) => void;
}): Promise<Leave> {
  const { conversation, details, renderer, write, firstPrompt, resumed, forceQuit, exit } = params;

  if (details.models.length > 0) {
    write(
      `→ models: ${details.models.map(({ name }) => name).join(', ')} (/model <name> to switch)\n`,
    );
  }

  write('→ /help for help, /exit or Ctrl+D to leave, /close to end the conversation\n\n');

  // Tab after `/` completes skill names (read fresh, so a new skill is offered at once) and commands.
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
    completer: async (before: string) =>
      completeChatLine({ before, skills: await conversation.skills() }),
  });
  // Read lines from the start, so lines typed (or piped in) while the first prompt runs are kept;
  // readline only listens once its iterator exists.
  const lines = input[Symbol.asyncIterator]();
  let inputOpen = true;
  let quitting = false;
  /** Set by the command or key that left; unset when the input simply ended. */
  const left: { how?: Leave } = {};
  const leave = (how: Leave) => {
    left.how = how;
    quitting = true;
    input.close();
  };

  input.once('close', () => (inputOpen = false));

  const session: ChatSession = new ChatSession({
    conversation,
    renderer,
    // Line mode is plain text: what `/changes` prints is styled for the screen, so drop that.
    write: (text) => write(stripVTControlCharacters(text)),
    onExit: leave,
  });

  params.track(() => session.pending);

  // readline owns Ctrl+C while it reads, so it is the signal source here, not `process`.
  const ctrlC = interruptOnCtrlC({
    write,
    source: input,
    stop: () => session.stop(),
    onIdle: () => leave('detach'),
    forceQuit: () => {
      quitting = true;

      return forceQuit();
    },
    ...(exit && { exit }),
  });

  const following = new AbortController();

  params.signal?.addEventListener('abort', () => following.abort(), { once: true });

  try {
    // Every run's output comes through the feed, so losing it ends what was running.
    if (resumed) {
      await followAttached({
        conversation,
        session,
        notice: (text) => write(`${text}\n`),
        signal: following.signal,
      });
    } else {
      await followTranscript({ conversation, session, signal: following.signal });
    }

    if (firstPrompt) session.submit(firstPrompt);

    input.setPrompt('› ');
    if (inputOpen) input.prompt();

    // Keep reading during a run: commands run at once and prompts go to the backend's queue.
    for (let next = await lines.next(); !next.done && !quitting; next = await lines.next()) {
      session.submit(next.value);
      if (quitting) break;
      if (inputOpen) input.prompt();
    }

    // A `/exit` read just before the input ended is still being handled: it decides, not the end.
    await session.handled();
    if (left.how) return left.how;

    // Input that ended on a terminal is Ctrl+D, typed. Piped input ended with no `/exit`: nothing
    // is left to come back to, so the chat closes. EOF ends input, not the lines already sent:
    // the backend runs them, and the chat waits.
    if (params.typed) return 'detach';
    await session.idle();

    return 'close';
  } finally {
    ctrlC.dispose();
    following.abort();
    input.close();
  }
}
