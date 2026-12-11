import { afterEach, describe, expect, it, vi } from 'vitest';
import { reportChatFailure } from '../../chat/chat-failure.helper.js';
import { childNode } from '../../testing/tree-feed.fake.js';
import { runTerminalFollow } from '../run-follow.helper.js';
import { showing } from '../testing/follow-show.fake.js';
import {
  followArgs,
  followWorld,
  HELPER,
  WORLD_CONVERSATION,
} from '../testing/follow-world.fake.js';

const BOTH = { stdin: true, stdout: true };

afterEach(() => {
  process.exitCode = undefined;
  vi.restoreAllMocks();
});

/** What the entry point says on stderr, and the exit code, when `run` fails as it would there. */
async function refusedWith(run: () => Promise<unknown>) {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);

  try {
    await run();
  } catch (caughtError) {
    reportChatFailure(caughtError);
  }

  return { said: error.mock.calls.map(([text]) => String(text)), exitCode: process.exitCode };
}

/** A refusal is one clear line, and the process ends with 1. */
function expectOneLine(refused: { said: string[]; exitCode: unknown }, part: string) {
  expect(refused.said).toHaveLength(1);
  expect(refused.said[0]).toContain(part);
  expect(refused.said[0]).not.toContain('\n');
  expect(refused.exitCode).toBe(1);
}

describe('the follow command refuses what it cannot follow', () => {
  it.each([[[]], [['only-one']], [[WORLD_CONVERSATION, 'helper', 'extra']]])(
    'a wrong command line %j: shows the usage',
    async (args) => {
      const refused = await refusedWith(() => runTerminalFollow({ args, terminals: BOTH }));

      expectOneLine(refused, 'Usage: follow <conversation id> <session id>');
    },
  );

  it('a conversation id that is not one', async () => {
    const refused = await refusedWith(() =>
      runTerminalFollow({ args: ['not-a-uuid', 'helper'], terminals: BOTH }),
    );

    expectOneLine(refused, 'the conversation id is a lowercase UUID');
  });

  it.each([
    ['output', { stdin: true, stdout: false }, 'standard output is not one'],
    ['input', { stdin: false, stdout: true }, 'standard input is not one'],
    [
      'input and output',
      { stdin: false, stdout: false },
      'neither standard input nor standard output',
    ],
  ])(
    '%s that is not a terminal: no plain form, and it names what is wrong',
    async (_what, terminals, part) => {
      const refused = await refusedWith(() =>
        runTerminalFollow({ args: followArgs('helper'), terminals }),
      );

      expectOneLine(refused, 'needs a terminal');
      expectOneLine(refused, part);
    },
  );

  it('no backend to attach to: it never starts one', async () => {
    const refused = await refusedWith(() =>
      runTerminalFollow({ args: followArgs('helper'), terminals: BOTH, env: {} }),
    );

    expectOneLine(refused, 'BACKEND_URL and BACKEND_TOKEN');
  });

  it('a conversation that is not running: says so, and asks for nothing that would reopen it', async () => {
    const world = followWorld({
      handlers: { streamChannels: () => ({ refuse: { status: 404, code: 'not_found' } }) },
    });
    const shown = showing({ world, node: 'helper' });
    const refused = await refusedWith(() => shown.done);

    expectOneLine(refused, 'is not running');
    expect(refused.said[0]).toContain(WORLD_CONVERSATION);
    // Only reads were made (the model names, then the tree): no reopen, resume, prompt, stop or close.
    expect(world.routes()).toEqual(['getConversation', 'streamChannels']);
    expect(shown.drawn()).toBe('');
  });

  it.each([
    ['a node the conversation does not have', 'ghost', 'there is no node ghost'],
    ['the main agent', 'main', 'main is the main agent'],
    ['a command', 'build', 'build is a command, not a sub-agent'],
    ['a service', 'dev', 'dev is a service, not a sub-agent'],
  ])('%s', async (_what, node, message) => {
    const world = followWorld({
      nodes: [
        HELPER,
        childNode({ id: 'build', kind: 'command' }),
        childNode({ id: 'dev', kind: 'service' }),
      ],
    });
    const shown = showing({ world, node });
    const refused = await refusedWith(() => shown.done);

    expectOneLine(refused, message);
    // Nothing was drawn, and no channel but the tree's and the usage's was opened for it.
    expect(shown.drawn()).toBe('');
    expect(world.subscriptions().map(({ subscriptions }) => subscriptions[0]?.channel)).toEqual([
      'tree',
    ]);
  });
});
