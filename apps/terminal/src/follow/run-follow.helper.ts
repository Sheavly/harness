import type { Terminal } from '@earendil-works/pi-tui';
import { createClient } from '@sheavly/client/client/client.helper';
import { AnswerError, RefusedError } from '@sheavly/client/errors/client.errors';
import { connectBackend } from '../client/backend.helper.js';
import type { Backend, FoundBackend } from '../client/client.types.js';
import { attachedTo } from '../client/session.helper.js';
import { RemoteConversation } from '../client/conversation.service.js';
import { FollowNeedsTerminalError, FollowNoBackendError } from '../errors/follow.errors.js';
import { ReactView } from '../react-screen/react-view.service.js';
import type { ViewsFooter } from '../react-screen/views-footer.service.js';
import { closeViewsThen } from '../tui/follow-views.helper.js';
import { createChatLook } from '../render/chat-look.utils.js';
import { ModelNames } from '../render/model-names.service.js';
import { Renderer } from '../render/render.service.js';
import { paletteFromEnv } from '../theme/theme.helper.js';
import { ScrollbackTerminal } from '../tui/scrollback-terminal.service.js';
import { harnessColumns } from '../tui/view.utils.js';
import { FIRST_STATUS, LEAVE_SIGNALS, LOST_FEED_EXIT_CODE } from './follow.constants.js';
import type { FollowTarget } from './follow.types.js';
import { parseFollowArgs } from './follow-args.utils.js';
import { followSubAgent } from './follow-feed.helper.js';
import { followNodeViews } from './follow-node-views.helper.js';
import { FollowScreen } from './follow-screen.service.js';
import { FollowSession } from './follow-session.service.js';
import { nodeStatusOf, usageStatusOf } from './follow-status.utils.js';

/**
 * Shows one sub-agent of a running conversation on `terminal`, read-only, until the user leaves
 * (Ctrl+C or Ctrl+D) or a signal ends the process: the agent's task and everything it does, drawn
 * as the chat draws it, with its model, state and usage in the status line. An agent that ended
 * stays on the screen. It restores the terminal however it ends, and sends nothing to the
 * conversation: it never submits, stops, answers an approval or closes it.
 *
 * Throws what `followSubAgent` throws before anything is drawn (`FollowNotRunningError`,
 * `FollowNodeError`), and a refusal or a failed connection as it is.
 */
export async function showSubAgent(params: {
  backend: Backend;
  target: FollowTarget;
  terminal: Terminal;
  env: NodeJS.ProcessEnv;
  stdout?: NodeJS.WritableStream;
}): Promise<void> {
  const { backend, target, terminal, env, stdout } = params;
  // Before anything is drawn: a theme that doesn't exist fails here, with the ones there are.
  const palette = paletteFromEnv(env);
  const view = new ReactView({
    readOnly: true,
    terminal,
    palette,
    status: FIRST_STATUS,
    ...(stdout && { stdout }),
  });
  const screen = new FollowScreen({ view, status: FIRST_STATUS });
  // What a model's id is called: the conversation lists its models by name, read before the node
  // is shown so the status line and the cards never say an id.
  const names = new ModelNames();
  const conversation = RemoteConversation.at({ backend, id: target.conversation });
  const session = new FollowSession({
    renderer: new Renderer(
      screen.write,
      createChatLook({ palette, columns: () => harnessColumns(view.columns) }),
      screen.reply,
      names,
    ),
    write: screen.write,
    hooks: {
      onEcho: (text) => screen.echo(text),
      onTurnEnd: (outcome) => {
        screen.endTurn(outcome);
        // After the run's end, so what a view writes never lands inside it.
        views?.commitLive();
      },
      onWakeEnd: () => {
        screen.endRun();
        views?.commitLive();
      },
      // Before the notice that says the agent ended, which closes the screen's account of it.
      onAgentEnd: () => views?.commitLive(),
      onStatus: (patch) => screen.setStatus(patch),
      onNotice: (text) => screen.notice(text),
    },
  });
  // The followed agent's views: made when the agent is found, so none is followed for a node that is not one.
  let views: ViewsFooter | undefined;
  const watching = new AbortController();
  // A tree or usage feed that is lost before the agent ended is a lost feed too, as the agent's channel is.
  let troubled = false;
  const stopLeavingOnSignals = leaveOnSignals(screen);

  try {
    // Part of connecting, so a leave while the backend has not answered ends the wait as before.
    const connecting = fillNames({ conversation, names, signal: watching.signal }).then(() =>
      followSubAgent({
        client: createClient(backend),
        target,
        signal: watching.signal,
        handlers: {
          session,
          onNode: (node) => screen.setStatus(nodeStatusOf({ node, names })),
          onUsage: (usage) => screen.setStatus(usageStatusOf(usage)),
          // Not after a leave: a screen the user already left must not start.
          onReady: () => {
            if (watching.signal.aborted || screen.left) return;

            screen.start();
            views = followNodeViews({
              conversation,
              view,
              node: target.node,
              write: screen.write,
              notice: (text) => screen.notice(text),
            });
          },
          onTrouble: (text) => {
            // A clean end wins: the conversation closing after it is not a loss, and says nothing.
            if (session.hasEnded) return;
            troubled = true;
            screen.notice(text);
          },
        },
      }),
    );

    // A leave (a key or a signal) ends the wait for a backend that does not answer: the race
    // also handles what `connecting` fails with after it lost.
    await Promise.race([connecting, screen.finished]);
    await screen.finished;

    if ((troubled || session.lost) && process.exitCode === undefined) {
      process.exitCode = LOST_FEED_EXIT_CODE;
    }
  } finally {
    // What is live is written first, so the scrollback keeps what the user saw.
    closeViewsThen({
      views,
      then: () => {
        stopLeavingOnSignals();
        watching.abort();
        screen.stop();
      },
    });
  }
}

/**
 * Reads the names of the conversation's models into `names`. A conversation the backend refuses
 * or cannot answer for says no names (the status line then says the model is unknown, as it does
 * for a model the conversation does not list), and `followSubAgent` that follows fails with the
 * reason it always did; any other failure is a bug and goes on.
 */
async function fillNames(params: {
  conversation: RemoteConversation;
  names: ModelNames;
  signal: AbortSignal;
}): Promise<void> {
  const { conversation, names, signal } = params;

  try {
    const details = await conversation.details(signal);

    names.fill([details.model, ...details.models]);
  } catch (caughtError) {
    if (!(caughtError instanceof RefusedError || caughtError instanceof AnswerError)) {
      throw caughtError;
    }
  }
}

/**
 * Makes a hangup, an interrupt or a terminate signal end the follower the way Ctrl+C does, and
 * with the usual exit code, whether the screen is up or the backend has not answered yet. A key
 * is Ctrl+C in raw mode; a signal from outside never reaches the screen's key handler. Returns
 * the function that removes the handlers. Only the follower ends: nothing reaches the conversation.
 */
function leaveOnSignals(screen: FollowScreen): () => void {
  const handlers = LEAVE_SIGNALS.map(([signal, code]) => {
    const handler = () => {
      // The first leave keeps its code: a second signal while leaving changes nothing.
      if (!screen.left) process.exitCode = code;
      screen.leave();
    };

    // `on`, not `once`: the screen's own exit hook re-raises a signal that has no other listener
    // left, which would kill the process before `screen.stop()` restores the terminal.
    process.on(signal, handler);

    return () => process.off(signal, handler);
  });

  return () => {
    for (const remove of handlers) remove();
  };
}

/**
 * The follow command: `<conversation id> <session id>` in `args`, on the backend already running
 * (`BACKEND_URL` and `BACKEND_TOKEN`, or a `server` the caller found), which it only connects to:
 * it never starts, stops, reopens or closes anything. Throws `FollowUsageError` for a wrong
 * command line, `FollowNeedsTerminalError` when standard input or output is not a terminal,
 * `FollowNoBackendError` without a backend to attach to, and what `showSubAgent` throws;
 * `reportChatFailure` says how those end the process.
 */
export async function runTerminalFollow(
  params: {
    env?: NodeJS.ProcessEnv;
    args?: readonly string[];
    server?: FoundBackend;
    /** Whether standard input and output are terminals; this process's own streams' say by default. */
    terminals?: { stdin: boolean; stdout: boolean };
  } = {},
): Promise<void> {
  const { env = process.env, args = process.argv.slice(2), server } = params;
  const { terminals = { stdin: process.stdin.isTTY, stdout: process.stdout.isTTY } } = params;
  const target = parseFollowArgs(args);

  if (!terminals.stdin || !terminals.stdout) throw new FollowNeedsTerminalError(terminals);

  await showSubAgent({
    backend: await backendOf({ env, server }),
    target,
    terminal: new ScrollbackTerminal(),
    env,
  });
}

/** The backend to attach to: the one found, or the one `env` names; a follower never starts one. */
async function backendOf(params: {
  env: NodeJS.ProcessEnv;
  server: FoundBackend | undefined;
}): Promise<Backend> {
  const { env, server } = params;

  if (server) return attachedTo(server);

  if (!env.BACKEND_URL) throw new FollowNoBackendError();

  // With `BACKEND_URL` set it only connects: nothing is started, so nothing is left to stop.
  return connectBackend({ env, onOutput: () => undefined });
}
