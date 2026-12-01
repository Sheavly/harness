/**
 * Follows one sub-agent of a running conversation on the terminal, read-only, drawn as the chat
 * draws it: its task, everything it does, and its model, state and usage in the status line.
 *
 *   npm run follow -w @sheavly/terminal -- <conversation id> <session id>
 *
 * It attaches to a backend that is already running (BACKEND_URL and BACKEND_TOKEN), shows a
 * conversation that is running and never starts, reopens or closes one. Ctrl+C or Ctrl+D leaves
 * and nothing reaches the conversation; an agent that ended stays on the screen until then.
 * It needs a terminal. See apps/terminal/docs/follow.md.
 */
import { reportChatFailure } from './chat/chat-failure.helper.js';
import { runTerminalFollow } from './follow/run-follow.helper.js';

// npm runs a workspace's script inside apps/terminal; work from the folder it was started in
// (npm's INIT_CWD), so the follower sees the same folder the user does.
if (process.env.INIT_CWD) process.chdir(process.env.INIT_CWD);

try {
  await runTerminalFollow();
} catch (caughtError) {
  reportChatFailure(caughtError);
}
