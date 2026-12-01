import type { EventEmitter } from 'node:events';
import { closeSession } from '../client/session.helper.js';
import type { Backend } from '../client/client.types.js';
import type { RemoteConversation } from '../client/conversation.service.js';
import type { Leave, PendingWork } from './chat.types.js';
import { detachedLine, isGoneTerminal } from './chat.utils.js';

type LeaveParams = {
  backend: Backend;
  conversation: RemoteConversation;
  write: (text: string) => void;
  /** The terminal's output: a line written to a terminal that is gone fails on it, later. */
  output: EventEmitter;
  subscriptions: AbortController;
  /** What goes on if the chat detaches, read when leaving starts. */
  pending: () => PendingWork;
};

/**
 * The one way the chat ends, whichever route led to it (a command, a key, a signal, the end of
 * input): `leave(how)` runs once, and a later call, with whatever `how`, gets the first one's
 * result, so a signal during a normal exit prints and closes nothing twice.
 *
 * It first reads `pending` and aborts the chat's own subscriptions (`subscriptions`). Then:
 *
 * - `close` closes the conversation, stops the backend this terminal started, and says it ended.
 * - `detach` leaves the conversation as it is (its run, tasks and queued lines go on) and says
 *   how to come back, and that a run or lines are still going when they are. A backend this
 *   terminal started (`!backend.attached`) cannot outlive the terminal, and the conversation
 *   cannot outlive it: that case closes the conversation, stops the backend and says it ended.
 *
 * What it says never stops it: a terminal that hung up has nothing to write to.
 */
export function createLeave(params: LeaveParams): (how: Leave) => Promise<void> {
  let leaving: Promise<void> | undefined;

  return (how) => (leaving ??= leaveSession({ ...params, how }));
}

async function leaveSession(params: LeaveParams & { how: Leave }): Promise<void> {
  const { how, backend, conversation, subscriptions, output, write } = params;
  const pending = params.pending();

  // A failed write reports later, as an event nobody else handles: the listener stays, as the
  // process is leaving; off first, so leaving twice in one process adds one.
  output.off('error', ignoreGoneTerminal);
  output.on('error', ignoreGoneTerminal);
  subscriptions.abort();

  if (how === 'detach' && backend.attached) {
    say({ write, text: detachedLine({ id: conversation.id, pending }) });

    return;
  }

  await closeSession({ backend, conversation });
  say({ write, text: '→ conversation ended\n' });
}

/** The terminal may be gone after a hangup; leaving goes on without it. */
function ignoreGoneTerminal(): void {
  // Nothing to do: there is no one left to tell.
}

function say(params: { write: (text: string) => void; text: string }): void {
  try {
    params.write(params.text);
  } catch (caughtError) {
    // The terminal may be gone after a hangup: the line is lost, leaving is not. Any other
    // failure is a bug and is not hidden.
    if (!isGoneTerminal(caughtError)) throw caughtError;
  }
}
