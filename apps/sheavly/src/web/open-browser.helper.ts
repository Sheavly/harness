import { WebError } from '../errors/cli.errors.js';
import {
  INVALID_LINK_MESSAGE,
  LAUNCH_URL_PATTERN,
  OPENER_GRACE_MS,
  OPENER_PROGRAMS,
  OPENER_WITHHELD_ENV,
  OPEN_FAILED_MESSAGE,
} from './web.constants.js';
import type { OpenBrowser, OpenerChild, SpawnOpener } from './web.types.js';

/** The opener program of a platform, as its constants name it: the freedesktop one for any other. */
function openerFor(platform: NodeJS.Platform): { program: string; leading: readonly string[] } {
  return Object.hasOwn(OPENER_PROGRAMS, platform)
    ? OPENER_PROGRAMS[platform as keyof typeof OPENER_PROGRAMS]
    : OPENER_PROGRAMS.linux;
}

/** `env` without the variables that hold a token: the opener needs the rest (display, session). */
function withoutTokens(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).filter(([name]) => !OPENER_WITHHELD_ENV.includes(name)),
  );
}

/**
 * Resolves once the opener has started: it exited with 0, or it is still running after a moment
 * (a browser that stays in front). Rejects with the fixed `WebError` when it cannot be started
 * (not installed) or exits with a failure: the error carries nothing of the program's output.
 */
function untilStarted(child: OpenerChild): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, OPENER_GRACE_MS);

    // The command ends at once on a stop, so this wait must not keep the process alive; the gateway
    // that listens does that while the command runs.
    timer.unref();

    const fail = () => {
      clearTimeout(timer);
      reject(new WebError(OPEN_FAILED_MESSAGE));
    };

    child.once('error', fail);
    child.once('exit', (code: number | null) => {
      clearTimeout(timer);

      if (code === 0) resolve();
      else fail();
    });
  });
}

/**
 * Starts the opener, left running on its own (`detached`, `unref`) so a browser that stays open
 * does not keep this command alive. A `spawn` that throws (Node's own message may name the
 * program's arguments, which hold the link) becomes the fixed `WebError`.
 */
function startOpener(params: {
  spawn: SpawnOpener;
  program: string;
  args: readonly string[];
  env: NodeJS.ProcessEnv;
}): OpenerChild {
  const { spawn, program, args, env } = params;

  try {
    const child = spawn(program, args, {
      shell: false,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: withoutTokens(env),
    });

    child.unref();

    return child;
  } catch (caughtError) {
    throw new WebError(OPEN_FAILED_MESSAGE, { cause: caughtError });
  }
}

/**
 * Opens a link in the user's browser by starting the platform's opener program with the link as
 * its one argument: `spawn` is given the program and an argument list, never a command line, and
 * `shell: false`, so nothing in the link is ever read by a shell. The link is the gateway's own
 * (its origin and a one-time code) and is checked against that shape before anything starts, so it
 * can never begin with a dash or name another host. The opener gets the environment minus the
 * token variables. `spawn` is passed in: only the entry file has the real one, and a test passes a fake.
 * @throws WebError when the link has another shape, the opener cannot start or it fails.
 */
export function createBrowserOpener(params: {
  platform: NodeJS.Platform;
  spawn: SpawnOpener;
  env: NodeJS.ProcessEnv;
}): OpenBrowser {
  const { platform, spawn, env } = params;
  const { program, leading } = openerFor(platform);

  return async ({ url }) => {
    if (!LAUNCH_URL_PATTERN.test(url)) throw new WebError(INVALID_LINK_MESSAGE);

    await untilStarted(startOpener({ spawn, program, args: [...leading, url], env }));
  };
}
