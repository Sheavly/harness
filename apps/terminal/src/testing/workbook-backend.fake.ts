import { vi } from 'vitest';
import { fakeServer } from '@sheavly/client/testing/fake-server.fake';
import type { FakeHandlers } from '@sheavly/client/testing/testing.types';
import type { PromptSent } from '@sheavly/protocol/node-command/node-command.types';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { PROMPT_MESSAGE } from '../chat/testing/prompt-answers.fake.js';
import { connectBackend } from '../client/backend.helper.js';
import type { WorkbookStore } from '../workbook/store.service.js';
import { nodeFeeds, routeChannels } from './channels-feed.fake.js';
import { itemIdOf } from './item-feed.fake.js';
import { endsOnAbort } from './remote-conversation.fake.js';
import type { BackendWorld } from './testing.types.js';
import { MAIN_AGENT, treeFeed } from './tree-feed.fake.js';
import {
  FAKE_CONVERSATION,
  FAKE_MAIN_SESSION,
  fakeConversationDetails,
} from './workbook-run.fake.js';

const MAIN = nodeIdSchema.parse(MAIN_AGENT.id);
const SESSION = { id: FAKE_MAIN_SESSION, rootId: FAKE_MAIN_SESSION, depth: 1 as const };

/**
 * Test-only: the world of a scripted backend: its tree has the main agent, whose channel has been
 * opened, and `start`, `finish` and `fail` write that agent's run as the loop's events and the
 * host's `run_started` do, for the prompt every scripted backend answers with `PROMPT_MESSAGE`.
 */
export function backendWorld(): BackendWorld {
  const tree = treeFeed();
  const nodes = nodeFeeds();
  const main = nodes.of(MAIN);
  let seq = 0;
  const done = (reason: 'completed' | 'interrupted' | 'failed') => {
    main.event({
      event: { seq: (seq += 1), type: 'done', reason, session: SESSION },
      messageId: PROMPT_MESSAGE,
    });
  };

  main.opened();

  return {
    tree,
    nodes,
    main,
    start: (text) => main.runStarted({ cause: 'prompt', messageId: PROMPT_MESSAGE, text }),
    finish: (reason = 'completed') => done(reason),
    fail: (error) => {
      main.event({
        event: { seq: (seq += 1), type: 'run_failed', error, session: SESSION },
        messageId: PROMPT_MESSAGE,
      });
      done('failed');
    },
  };
}

/**
 * Test-only: a tool item of an agent's channel: the call `callId` of `run_command`, and what became
 * of it (`end`: a `result`, or the `task` it launched).
 */
export function toolCallItem(params: { n: number; callId: string; end: object }): object {
  const { n, callId, end } = params;

  return {
    kind: 'tool_call',
    id: itemIdOf(n),
    callId,
    name: 'run_command',
    description: `Step ${callId}`,
    turn: 0,
    input: { command: callId },
    reason: 'completed',
    ...end,
  };
}

/** Test-only: a reply of an agent's channel, as an item: its text, completed. */
export function replyItem(params: { n: number; text: string }): object {
  return { kind: 'message', id: itemIdOf(params.n), text: params.text, reason: 'completed' };
}

/** Test-only: the answer a scripted backend gives a prompt: it started on the main agent. */
export function startedOnMain(): PromptSent {
  return { status: 'started', node: MAIN, messageId: PROMPT_MESSAGE, queued: [] };
}

/**
 * Test-only: a backend the workbook runs on, served as the real one serves a conversation: its
 * tree and each node's channel over `streamChannels`, a prompt answered at once, and what the run
 * does told by `onPrompt` to the channels it holds. `handlers` is told the world to override or add
 * routes (an approval stream). `connectBackend`, which the test's file replaces, answers with it.
 * `closed` is how many times the conversation was closed, and `stop` the backend's stop.
 */
export function scriptedBackend(params: {
  store: WorkbookStore;
  /** The prompt the run is named after, whose workspace the conversation says it works in. */
  prompt?: string;
  onPrompt: (world: BackendWorld, text: string) => void;
  handlers?: (world: BackendWorld) => FakeHandlers;
  /** Runs when the conversation is closed, as the backend ends what it served for it. */
  onClose?: () => void;
}) {
  const { store, prompt = 'fixture', onPrompt, onClose } = params;
  const world = backendWorld();
  let closed = 0;
  const server = fakeServer({
    startConversation: () => ({ id: FAKE_CONVERSATION }),
    getConversation: () => fakeConversationDetails(store.runWorkspaceDir(prompt)),
    streamChannels: (call) => routeChannels({ call, tree: world.tree, nodes: world.nodes }),
    sendPrompt: ({ body }) => {
      onPrompt(world, (body as { text: string }).text);

      return startedOnMain();
    },
    getMessages: () => ({ messages: [] }),
    closeConversation: () => {
      closed += 1;
      onClose?.();
    },
    stopPrompt: () => undefined,
    ...params.handlers?.(world),
  });
  const stop = vi.fn(async () => undefined);

  vi.mocked(connectBackend).mockResolvedValue({
    url: 'http://fake.test',
    token: 'fake',
    fetch: async (input, init) =>
      endsOnAbort({ response: await server.fetch(input, init), signal: init?.signal }),
    // A dropped stream is lost at once, so a failing fake stream fails the run without waiting.
    reconnect: { attempts: 0 },
    stop,
  });

  return { world, server, stop, closed: () => closed };
}
