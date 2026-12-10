import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { fakeTerminal } from '../../testing/terminal.fake.js';
import { until } from '../../testing/tree-feed.fake.js';
import { showSubAgent } from '../run-follow.helper.js';
import { targetOf, type followWorld } from './follow-world.fake.js';

/**
 * Test-only: the follower showing `node` of `world` on a fake terminal, whose output is read as it
 * was written (`drawn`) or as text (`text`). `done` is the follower's own promise; `settled` says
 * whether it has ended. `type` presses keys at the terminal; `started` waits until the screen is up
 * and the agent's channel is open, the last request a follower makes.
 */
export function showing(params: {
  world: ReturnType<typeof followWorld>;
  node: string;
  env?: NodeJS.ProcessEnv;
  columns?: number;
}) {
  const { world, node, env = {}, columns = 80 } = params;
  const terminal = fakeTerminal(columns);
  const stdout = Object.assign(new PassThrough(), { isTTY: false, columns, rows: 24 });
  let drawn = '';
  let settled = false;
  let failure: unknown;

  stdout.setEncoding('utf8');
  stdout.on('data', (chunk: string) => (drawn += chunk));

  const done = showSubAgent({
    backend: world.backend,
    target: targetOf(node),
    terminal,
    env,
    stdout,
  });

  void done.then(
    () => (settled = true),
    (caughtError: unknown) => {
      settled = true;
      failure = caughtError;
    },
  );

  return {
    done,
    terminal,
    drawn: () => drawn,
    text: () => stripVTControlCharacters(drawn),
    settled: () => settled,
    /** What the follower failed with, once it has; none while it runs or after it ended well. */
    failure: () => failure,
    type: async (data: string) => {
      terminal.type(data);
      await new Promise((resolve) => setTimeout(resolve, 20));
    },
    /** Waits until the tree, the views, the usage and the agent's channel have all been opened. */
    started: () => until(() => world.subscriptions().length >= 4),
  };
}
