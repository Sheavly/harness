import { TuiMainScreen } from '@earendil-works/pi-tui';
import { answerWhileWaiting } from '@sheavly/client/approvals/approvals.helper';
import type { ApprovalId } from '@sheavly/protocol/approval/approval.types';
import type { ConversationDetails } from '@sheavly/protocol/server/server.types';
import { ChatSession } from '../chat/chat-session.service.js';
import { followAttached } from '../chat/follow-attached.helper.js';
import { followTranscript } from '../chat/follow-transcript.helper.js';
import { NodeTitles } from '../chat/node-titles.service.js';
import { describeFailure } from '../render/terminal-text.utils.js';
import { TerminalBell } from '../bell/bell.service.js';
import { ReplayQuiet } from './replay-quiet.service.js';
import { ScrollbackTerminal } from './scrollback-terminal.service.js';
import type { AskedApproval } from '../client/client.types.js';
import type { RemoteConversation } from '../client/conversation.service.js';
import { configureHyperlinks, createFileLinker } from '../links/links.helper.js';
import { createChatLook } from '../render/chat-look.utils.js';
import { ModelNames } from '../render/model-names.service.js';
import type { ApprovalWaits } from '../render/approval-waits.service.js';
import { Renderer } from '../render/render.service.js';
import { ReactView } from '../react-screen/react-view.service.js';
import type { ViewsFooter } from '../react-screen/views-footer.service.js';
import { paletteFromEnv } from '../theme/theme.helper.js';
import { NO_PANELS_SAID } from '../views/panel-list.constants.js';
import { createClassicView } from './classic-view.helper.js';
import { closeViewsThen, followViews } from './follow-views.helper.js';
import { ChatScreen } from './chat-screen.service.js';
import { harnessColumns } from './view.utils.js';
import type { Leave, RunState } from '../chat/chat.types.js';
import type { ApprovalAnswer, ScreenChat, StatusInfo } from './tui.types.js';

/**
 * Runs the chat on the terminal's main screen: the conversation's text and the approvals it asks
 * for, an editor that sends follow-ups while it works, and a status line. Starts listening
 * for approvals before it takes any line, so the first command that needs one waits for the user
 * instead of being refused.
 *
 * `firstPrompt` is sent as soon as the screen is up. The caller prints its own startup lines
 * before this, so they stay above the screen in the scrollback.
 */
export async function startScreenChat(params: {
  conversation: RemoteConversation;
  details: ConversationDetails;
  skills: { name: string; description?: string }[];
  firstPrompt: string | undefined;
  /** The conversation was resumed: what it holds is drawn first, with no bell and no refresh. */
  resumed?: boolean;
  reducedMotion?: boolean;
  bell?: boolean;
  /** Aborting it ends the screen's subscriptions, as a signal that detaches the chat does. */
  signal?: AbortSignal;
}): Promise<ScreenChat> {
  const { conversation, details, firstPrompt } = params;
  // Before anything is drawn: a theme that doesn't exist fails here, with the ones there are.
  const palette = paletteFromEnv(process.env);

  configureHyperlinks(process.env);

  const watching = new AbortController();

  params.signal?.addEventListener('abort', () => watching.abort(), { once: true });

  const status = {
    state: 'ready' as const,
    model: details.model.name,
    modelEffort: details.model.effort ?? 'medium',
    mode: details.permissionMode,
    ...branchOf(details),
    tasks: 0,
  };
  const editorOptions = {
    commands: [...ChatScreen.commands, ...params.skills],
    cwd: details.workspace,
    palette,
  };
  const terminal = new ScrollbackTerminal();
  const bell = new TerminalBell({
    enabled: params.bell ?? false,
    write: (text) => terminal.write(text),
  });
  const view =
    process.env.SHEAVLY_TUI === 'classic'
      ? createClassicView({ ...editorOptions, tui: new TuiMainScreen(terminal) })
      : new ReactView({
          ...editorOptions,
          terminal,
          status,
          reducedMotion: params.reducedMotion ?? false,
        });
  const screen: ChatScreen = new ChatScreen({
    view,
    status,
    ...editorOptions,
    onSubmit: (line) => session.submit(line),
    onStop: () => {
      bell.finishTurn();

      return session.stop();
    },
    onAnswer: (answer) => {
      // The user's wait ends when the answer leaves, not when the tree tells it is resolved.
      renderer.approvalWaits.settled(answer.id);
      void answerApproval({ conversation, screen, answer });
    },
    onQuit: () => leave('detach'),
    onExpand: () => session.describeLatest(),
  });
  // The names of the conversation's models, for the cards of its sub-agents.
  const names = new ModelNames();

  names.fill([details.model, ...details.models]);

  const renderer = new Renderer(
    screen.write,
    createChatLook({ palette, columns: () => harnessColumns(view.columns) }),
    screen.reply,
    names,
  );
  // The live views of the screen, drawn in its footer and its status line.
  // Held in an object: the session below is made first and its callbacks read it when called.
  const shown: { views?: ViewsFooter } = {};
  // The cards this chat draws, for the label of a view anchored to one (a replay fills it too).
  const nodeTitles = new NodeTitles();
  let leave: (how: Leave) => void = () => undefined;
  const finished = new Promise<Leave>((resolve) => (leave = resolve));
  // What a resumed conversation's replay turns off: nothing in it is news.
  const quiet = new ReplayQuiet({ bell, refresh: () => refreshStatus({ conversation, screen }) });
  const session: ChatSession = new ChatSession({
    conversation,
    renderer,
    write: screen.write,
    columns: () => harnessColumns(view.columns),
    palette,
    linkFile: createFileLinker({ root: details.workspace, env: process.env }),
    nodeTitles,
    // The views are made after the session, so they are read when asked.
    panels: {
      list: () => shown.views?.listPanels() ?? NO_PANELS_SAID,
      show: (target) => shown.views?.showPanel(target) ?? NO_PANELS_SAID,
    },
    onSend: (text) => {
      bell.startTurn();
      screen.echo(text);
    },
    onReplyComplete: () => bell.replyCompleted(),
    onTurnEnd: (outcome) => {
      bell.finishTurn();
      screen.endTurn(outcome);
    },
    onQueue: (queue) => {
      screen.setQueue(queue);
      screen.setStatus({ queued: queue.length });
    },
    onTools: (tools) => {
      bell.watchTools(tools);
      screen.setStatus({ tools });
    },
    onThinking: (thinking) => screen.setStatus({ thinking }),
    onRunState: (run) => screen.setStatus(statusOfRun(run)),
    onBusy: (busy) => {
      // A run the backend started itself closes no turn; its reply gets its blank row here.
      if (!busy) {
        screen.endRun();
        // After the reply's end, so what a view writes never lands inside it.
        shown.views?.commitLive();
      }

      screen.setStatus({ state: busy ? 'working' : 'ready', ...(busy ? {} : { thinking: false }) });

      // A replayed run's end is the past: the status is refreshed once, after the replay.
      if (!busy && !quiet.replaying) refreshStatus({ conversation, screen });
    },
    onExit: (how) => leave(how),
  });

  // The approvals come from the conversation's tree.
  const watchApprovals = async (): Promise<void> => {
    const { ended } = await conversation.watchApprovals({
      onApproval: (asked) => askApproval({ asked, screen, bell, waits: renderer.approvalWaits }),
      onGone: (id) => forgetApproval({ id, screen, bell, waits: renderer.approvalWaits }),
      signal: watching.signal,
    });

    void ended.catch((caughtError: unknown) => {
      screen.notice(`✗ lost the approval stream: ${describeFailure(caughtError)}`);
    });
  };

  // Every run's output comes here: the user's lines, and the runs the backend starts itself. A
  // resumed conversation first draws what it holds, with what must not repeat turned off, and
  // only then listens for approvals: one already waiting is asked below the history it concerns.
  if (params.resumed) {
    await followAttached({
      conversation,
      session,
      notice: (text) => screen.notice(text),
      quiet,
      afterReplay: watchApprovals,
      signal: watching.signal,
    });
  } else {
    await watchApprovals();
    await followTranscript({ conversation, session, signal: watching.signal });
  }

  // The status line's counts of background work come from the conversation's tree.
  const background = await conversation.watchBackground({
    listener: (counts) => screen.setStatus(counts),
    signal: watching.signal,
  });

  void background.ended.catch((caughtError: unknown) => {
    screen.notice(`✗ lost the background status: ${describeFailure(caughtError)}`);
  });

  screen.start();
  // Not waited for: the usage is not what the chat needs, so a slow backend delays no prompt.
  void followUsage({ conversation, screen, signal: watching.signal });

  shown.views = followViews({
    watch: (watching) => conversation.watchViews(watching),
    view,
    write: screen.write,
    notice: (text) => screen.notice(text),
    anchorTitle: (node) => nodeTitles.titleOf(node),
    sources: conversation.sourcePort(),
  });

  // Lines queued before a restart are shown as waiting and not sent: reopening never runs them.
  session.restoreQueued(await conversation.queue());
  if (firstPrompt) session.submit(firstPrompt);

  return {
    finished:
      view instanceof ReactView
        ? Promise.race([finished, view.finished.then((): Leave => 'detach')])
        : finished,
    pending: () => session.pending,
    // Only this terminal's part ends: the run, the tasks and the lines waiting stay on the backend.
    stop: () => {
      bell.stop();

      // What is live is written first, so the scrollback keeps what the user saw.
      closeViewsThen({
        views: shown.views,
        then: () => {
          watching.abort();
          screen.stop();
        },
      });
    },
  };
}

/** Reads the model and the working branch again, which a run can change, into the status line. */
function refreshStatus(params: { conversation: RemoteConversation; screen: ChatScreen }): void {
  const { conversation, screen } = params;

  void conversation
    .details()
    .then((details) => {
      screen.setStatus({
        model: details.model.name,
        modelEffort: details.model.effort ?? 'medium',
        // Cleared when the root was, so the badge never outlives it.
        workingBranch: branchOf(details).workingBranch,
      });
    })
    .catch((caughtError: unknown) =>
      screen.notice(`Could not refresh model: ${describeFailure(caughtError)}`),
    );
}

/**
 * What the status line says for a held run: waiting on grouped tasks, `ready` when none are
 * grouped (a line sent now starts once the model has finished), `working` once it runs again.
 */
export function statusOfRun(
  run: RunState,
): Pick<StatusInfo, 'state' | 'awaitedTasks' | 'thinking'> {
  if (run.state === 'working') return { state: 'working' };
  // Not working, so a stale "thinking..." must not return with the next turn.
  if (run.groupedTasks === 0) return { state: 'ready', thinking: false };

  return { state: 'awaiting_tasks', awaitedTasks: run.groupedTasks, thinking: false };
}

/** The branch to show for the working root: its name, or "detached HEAD"; none without a root. */
function branchOf(details: ConversationDetails): { workingBranch?: string } {
  const { workingRoot } = details;

  if (!workingRoot) return {};

  return { workingBranch: workingRoot.branch ?? 'detached HEAD' };
}

/**
 * Shows the backend's usage in the status line: the total and the main agent's context, as it
 * counts them, replaced at each change (the figures are never added up here). The usage is not
 * what the chat needs to run, so it is started without waiting for it, and one that cannot be
 * followed, at the start or later, is said in a notice and the chat goes on without it.
 */
async function followUsage(params: {
  conversation: RemoteConversation;
  screen: ChatScreen;
  signal: AbortSignal;
}): Promise<void> {
  const { conversation, screen, signal } = params;

  try {
    const watch = await conversation.watchUsage({
      onChange: ({ total, context }) => screen.setStatus({ usage: total, context }),
      signal,
    });

    void watch.ended.catch((caughtError: unknown) => {
      screen.notice(`✗ lost the usage: ${describeFailure(caughtError)}`);
    });
  } catch (caughtError) {
    screen.notice(`✗ no usage in the status line: ${describeFailure(caughtError)}`);
  }
}

/** An approval that was asked appears on the screen, with the sub-agent that asked it. */
function askApproval(params: {
  asked: AskedApproval;
  screen: ChatScreen;
  bell: TerminalBell;
  waits: ApprovalWaits;
}): void {
  const { asked, screen, bell, waits } = params;

  waits.asked({ id: asked.request.id, callId: asked.request.callId });
  screen.ask(asked.request, asked.asker);
  bell.requestApproval(asked.request.id);
}

/** An approval that no longer waits (answered here or elsewhere, or given up) disappears. */
function forgetApproval(params: {
  id: ApprovalId;
  screen: ChatScreen;
  bell: TerminalBell;
  waits: ApprovalWaits;
}): void {
  const { id, screen, bell, waits } = params;

  waits.settled(id);
  screen.forget(id);
  bell.forgetApproval(id);
}

/**
 * Sends the user's answer. One already answered elsewhere (`unknown_approval`) is not a failure:
 * the screen has been told it is gone. Anything else is shown, and the command that waited is
 * left to the backend, which refuses what nobody answers when the prompt ends.
 */
async function answerApproval(params: {
  conversation: RemoteConversation;
  screen: ChatScreen;
  answer: ApprovalAnswer;
}): Promise<void> {
  const { conversation, screen, answer } = params;

  try {
    await answerWhileWaiting(() =>
      conversation.answerApproval({ approval: answer.id, response: answer.response }),
    );
  } catch (caughtError) {
    screen.notice(`✗ could not send your answer: ${describeFailure(caughtError)}`);
  }
}
