import { describe, expect, it, vi } from 'vitest';
import type { AttachedSource } from '@sheavly/client/attach/attach.types';
import { commandClosed, commandOpened, outputText } from '@sheavly/client/testing/frames.fake';
import type { FakeHandlers } from '@sheavly/client/testing/testing.types';
import { PROMPT_MESSAGE } from '../../chat/testing/prompt-answers.fake.js';
import { nodeFeeds, refusingStartOf } from '../../testing/channels-feed.fake.js';
import { openOnFake } from '../../testing/remote-conversation.fake.js';
import { childNode, treeFeed, until } from '../../testing/tree-feed.fake.js';
import { replyItem, startedOnMain } from '../../testing/workbook-backend.fake.js';
import { fakeConversationDetails } from '../../testing/workbook-run.fake.js';
import { sendAndRecord } from '../prompt-record.helper.js';

const SESSION = { id: 'main', rootId: 'main', depth: 1 as const };
const never = () => new AbortController().signal;
const brief = (entries: AttachedSource[]) =>
  entries.map((entry) => `${entry.channel}:${entry.type}`);

type World = { tree: ReturnType<typeof treeFeed>; nodes: ReturnType<typeof nodeFeeds> };

/** A conversation whose main agent's channel is open. */
function newWorld(): World {
  const world = { tree: treeFeed(), nodes: nodeFeeds() };

  world.nodes.of('main').opened();

  return world;
}

/** The main agent answers the prompt and its run ends, as the backend writes it. */
function endRun({ nodes }: World): void {
  const main = nodes.of('main');

  main.runStarted({ cause: 'prompt', messageId: PROMPT_MESSAGE, text: 'go' });
  main.event({
    event: { seq: 1, type: 'done', reason: 'completed', session: SESSION },
    messageId: PROMPT_MESSAGE,
  });
}

/** A sub-agent that opened and that the tree says ended, whose own channel has not closed. */
function helperEndedInTheTreeOnly({ tree, nodes }: World): void {
  nodes.of('a2').opened();
  tree.opened(childNode({ id: 'a2', kind: 'agent' }));
  tree.closed(childNode({ id: 'a2', kind: 'agent', state: 'completed' }));
}

/** Records one prompt on a fake backend whose answer to it is `script`; settles within 150 ms. */
async function recording(params: {
  script: (world: World) => void;
  handlers?: (world: World) => FakeHandlers;
}) {
  const world = newWorld();
  const { conversation } = await openOnFake({
    ...world,
    handlers: {
      getConversation: () => fakeConversationDetails('/workspace'),
      sendPrompt: () => {
        params.script(world);

        return startedOnMain();
      },
      ...params.handlers?.(world),
    },
  });
  const heard: AttachedSource[] = [];
  const sent = await sendAndRecord({
    conversation,
    text: 'go',
    onEntry: (entry) => void heard.push(entry),
    onLive: () => undefined,
    signal: never(),
    interrupt: never(),
    settleMs: 150,
  });

  return { ...sent, heard };
}

/**
 * Makes the wait for the channels to settle begin only once `count` items have reached the
 * recorder, so entries a test sends after stopping it are certainly offered before it ends.
 */
function settleAfterItems(params: {
  conversation: Awaited<ReturnType<typeof openOnFake>>['conversation'];
  count: number;
}): void {
  const { conversation, count } = params;
  const capture = conversation.captureChannels.bind(conversation);
  const offered: AttachedSource[] = [];
  const isItem = ({ type }: AttachedSource) => type === 'item';

  vi.spyOn(conversation, 'captureChannels').mockImplementation(async (captureParams) => {
    const captured = await capture({
      ...captureParams,
      onEntry: (entry) => {
        offered.push(entry);
        captureParams.onEntry(entry);
      },
    });

    return {
      ...captured,
      settled: async (settle) => {
        await until(() => offered.filter(isItem).length === count);

        return captured.settled(settle);
      },
    };
  });
}

describe('what the recording says of how complete it is', () => {
  it('is settled, with nothing read from a tail and nothing dropped, when every channel delivered its last entry', async () => {
    const { capture, outcome, heard } = await recording({
      script: (world) => {
        helperEndedInTheTreeOnly(world);
        world.nodes.of('a2').item({ item: replyItem({ n: 1, text: 'Done.' }) });
        world.nodes.of('a2').closed();
        endRun(world);
      },
    });

    expect(outcome).toBe('completed');
    expect(capture).toEqual({ settled: true, tailedChannels: [], droppedAfterStop: 0 });
    expect(brief(heard)).toEqual(expect.arrayContaining(['a2:item', 'a2:closed']));
  });

  it('is not settled when a channel the tree saw end never delivers its last entries within the bound', async () => {
    const { capture, outcome } = await recording({
      script: (world) => {
        helperEndedInTheTreeOnly(world);
        endRun(world);
      },
    });

    expect(outcome).toBe('completed');
    expect(capture).toEqual({ settled: false, tailedChannels: [], droppedAfterStop: 0 });
  });

  it('names a command channel it could only read from its tail', async () => {
    const { capture } = await recording({
      script: (world) => {
        const command = world.nodes.of('c3');

        command.raw(commandOpened('c3'));
        command.raw(outputText({ name: 'c3', offset: 0, text: 'the end\n' }));
        command.raw(commandClosed({ name: 'c3', bytes: 8 }));
        command.completed();
        world.tree.opened(childNode({ id: 'c3', kind: 'command' }));
        world.tree.closed(childNode({ id: 'c3', kind: 'command', state: 'completed' }));
        endRun(world);
      },
      // A read of the command's output from its start is past what one request may read.
      handlers: ({ tree, nodes }) => refusingStartOf({ channel: 'c3', tree, nodes }),
    });

    expect(capture).toEqual({ settled: true, tailedChannels: ['c3'], droppedAfterStop: 0 });
  });

  it('counts the entries that arrive after the recording was stopped, and does not tell them', async () => {
    const stop = new AbortController();
    const world = newWorld();
    const { conversation } = await openOnFake({
      ...world,
      handlers: {
        sendPrompt: () => {
          // A sub-agent still runs, so the wait for background work goes on until it is stopped.
          world.nodes.of('a2').opened();
          world.tree.opened(childNode({ id: 'a2', kind: 'agent' }));
          endRun(world);

          return startedOnMain();
        },
      },
    });
    const heard: AttachedSource[] = [];

    settleAfterItems({ conversation, count: 2 });

    const sending = sendAndRecord({
      conversation,
      text: 'go',
      onEntry: (entry) => void heard.push(entry),
      onLive: () => undefined,
      signal: stop.signal,
      interrupt: never(),
      settleMs: 150,
    });

    await until(() => brief(heard).includes('main:event'));
    stop.abort();
    world.nodes.of('a2').item({ item: replyItem({ n: 1, text: 'Late.' }) });
    world.nodes.of('a2').item({ item: replyItem({ n: 2, text: 'Later.' }) });

    const { capture } = await sending;

    expect(capture.droppedAfterStop).toBe(2);
    expect(brief(heard)).not.toContain('a2:item');
  });
});
