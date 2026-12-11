import path from 'node:path';
import { createClient } from '@sheavly/client/client/client.helper';
import type { Backend, FoundBackend } from '../client/client.types.js';
import { profileArgs } from '../client/profile-args.utils.js';
import { openSession } from '../client/session.helper.js';
import { SetupError } from '../errors/setup.errors.js';
import { abortingStop, interruptOnCtrlC } from '../interrupt/interrupt.helper.js';
import { prepareSetup } from '../setup/setup.helper.js';
import { startScreenChat } from '../tui/screen-chat.helper.js';
import { startPlainViews } from '../tui/plain-views.helper.js';
import type { Leave, PendingWork, PlainViews } from './chat.types.js';
import { createLeave } from './leave.helper.js';
import { runLineChat } from './line-chat.helper.js';
import { trackOpenLine } from './open-line.helper.js';

/**
 * Owns startup and shutdown, including setup before a conversation exists. It reads its settings
 * from `env` and `args` (the process's own by default, so a command in the same process passes
 * its own) and works in the current folder: the caller changes it first, as `chat.ts` does for
 * npm. Throws what could not start: a `SetupError`, a `BackendError`; `reportChatFailure` says
 * how those end the process. With `server` (a backend the caller found and verified) it connects
 * to that one, as it does to `BACKEND_URL`, and never starts or stops a backend.
 *
 * Leaving detaches (the conversation goes on) except for `/close`, input that simply ends and a
 * chat that fails, which close it; a backend this terminal started stops either way, and the
 * conversation with it (`createLeave`).
 */
export async function runTerminalChat(
  params: { env?: NodeJS.ProcessEnv; args?: readonly string[]; server?: FoundBackend } = {},
): Promise<void> {
  const { env = process.env, args = process.argv.slice(2), server } = params;
  const output = trackOpenLine((text) => void process.stdout.write(text));
  const write = output.write;
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  const workspace = path.resolve(env.WORKSPACE_ROOT ?? process.cwd());
  const session = await openSessionInterruptibly({
    write,
    args,
    env,
    workspace,
    interactive,
    ...(server && { server }),
  });

  if (!session) {
    process.exitCode = 130;

    return;
  }

  const { backend, conversation, details, renderer, prompt: firstPrompt, resumed } = session;
  const subscriptions = new AbortController();
  // What the chat would leave going; the route that runs says how to read it.
  let pending: () => PendingWork = () => ({ running: false, queued: 0 });
  const track = (read: () => PendingWork) => void (pending = read);
  const leave = createLeave({
    backend,
    conversation,
    write,
    output: process.stdout,
    subscriptions,
    pending: () => pending(),
  });
  // A hangup or a terminate signal leaves the way `/exit` does: the conversation goes on. The
  // handlers stay until the last leave has finished, so a signal during it waits for that same
  // leave (it runs once) and a second one is ignored, rather than killing the process mid-close.
  let signalled = false;
  const onSignal = (code: number) => {
    if (signalled) return;
    signalled = true;
    // The process ends at once: what the views still owe is not printed (`PlainViews.abandon`).
    views?.abandon();
    void leave('detach').finally(() => process.exit(code));
  };
  const onHangup = () => onSignal(129);
  const onTerminate = () => onSignal(143);
  // A chat that fails ends the conversation, as it did before leaving could detach.
  let how: Leave = 'close';

  process.on('SIGHUP', onHangup);
  process.on('SIGTERM', onTerminate);

  const leaveAndRelease = async () => {
    try {
      await leave(how);
    } finally {
      process.off('SIGHUP', onHangup);
      process.off('SIGTERM', onTerminate);
    }
  };

  const screen = interactive && !env.SHEAVLY_PLAIN;
  // The plain chat's views; the line chat closes them, and so does this if it never got to.
  const views: PlainViews | undefined = screen
    ? undefined
    : startPlainViews({
        watch: (watching) => conversation.watchViews(watching),
        write,
        lineOpen: output.open,
        sources: conversation.sourcePort(),
      });

  try {
    how = views
      ? await runLineChat({
          conversation,
          details,
          renderer,
          write,
          firstPrompt,
          resumed,
          views,
          // A second, deliberate Ctrl+C leaves at once, as the screen's does.
          forceQuit: () => {
            views.abandon();

            return leave('detach');
          },
          signal: subscriptions.signal,
          // Input that ends is a typed Ctrl+D only when stdin is a terminal, whatever stdout is.
          typed: process.stdin.isTTY,
          track,
        })
      : await runScreen({ backend, session, subscriptions: subscriptions.signal, track });
  } finally {
    try {
      views?.close();
    } finally {
      await leaveAndRelease();
    }
  }
}

/** Runs the screen chat until the user leaves, and returns how. Its own part ends either way. */
async function runScreen(params: {
  backend: Backend;
  session: Awaited<ReturnType<typeof openSession>>;
  subscriptions: AbortSignal;
  /** Given how to read the work the chat would leave going. */
  track: (pending: () => PendingWork) => void;
}): Promise<Leave> {
  const { backend, session, subscriptions, track } = params;
  const { conversation, details, prompt: firstPrompt, resumed } = session;
  const skills = (await conversation.skills()).map(({ name, description }) => ({
    name,
    description,
  }));
  const { terminal = {} } = await createClient(backend).call('getSetup', {});
  const chat = await startScreenChat({
    conversation,
    details,
    skills,
    firstPrompt,
    resumed,
    reducedMotion: terminal.reducedMotion ?? false,
    bell: terminal.bell ?? false,
    signal: subscriptions,
  });

  track(chat.pending);

  try {
    return await chat.finished;
  } finally {
    chat.stop();
  }
}

/**
 * Opens the chat's session with Ctrl+C live from the first moment, so a press while the backend
 * starts (or setup runs) stops that start. Undefined when it was interrupted: nothing to clean up,
 * as a backend that was starting has been stopped. The chat's own handlers take over after.
 */
async function openSessionInterruptibly(params: {
  write: (text: string) => void;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
  workspace: string;
  interactive: boolean;
  server?: FoundBackend;
}): Promise<Awaited<ReturnType<typeof openSession>> | undefined> {
  const { write, args, env, workspace, interactive, server } = params;

  // Setup binds a profile and sets the default; a run on a named profile changes neither.
  if (args.includes('--setup') && profileArgs(args).profile) {
    throw new SetupError(
      '--setup cannot be combined with --profile: setup changes which profile is used.',
    );
  }

  const startup = new AbortController();
  const ctrlC = interruptOnCtrlC({
    write,
    stop: abortingStop(startup),
    // Nothing exists yet to clean up: a starting backend is stopped by the abort itself.
    forceQuit: () => Promise.resolve(),
  });

  try {
    return await openSession({
      env,
      args: args.filter((arg) => arg !== '--setup'),
      write,
      workspace,
      signal: startup.signal,
      ...(server && { server }),
      prepare: (backend) =>
        prepareSetup({ backend, workspace, interactive, force: args.includes('--setup') }),
    });
  } catch (caughtError) {
    if (startup.signal.aborted) return undefined;
    throw caughtError;
  } finally {
    ctrlC.dispose();
  }
}
