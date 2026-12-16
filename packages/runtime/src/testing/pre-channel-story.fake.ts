import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import type { ItemId } from '@sheavly/protocol/item/item.types';
import type { LegacyStreamEntry } from '../format-steps/stream-to-channels/stream-form.types.js';
import type { PreChannelSources } from '../migration/pre-channel/pre-channel.types.js';
import { itemIdOf } from './item-events.fake.js';
import { loopBody } from './loop-events.fake.js';
import {
  assistantRecord,
  childId,
  childInfo,
  doneBody,
  endedAs,
  finishedTask,
  firstMessage,
  idleAfter,
  mainId,
  mainInfo,
  OldStream,
  secondMessage,
  storyModel,
  taskInfo,
  taskRunningBody,
  userRecord,
} from './pre-channel-stream.fake.js';

/**
 * Test-only: a small conversation as the releases before the channel layout stored it, and what
 * the builders make of one. The story: the main agent runs a prompt, which starts a sub-agent and a
 * command (a tool call each) and goes idle; a queued second prompt runs and the conversation closes.
 * Stream `seq` 0 is the main session starting, 3 the sub-agent starting, 9 and 10 the command's
 * start and end, 14 the queued prompt and 18 the end of the main session.
 *
 * With `ids` false it is a stream from before message ids: no entry names a message, and no queue
 * notice says what the second prompt was, so the history alone has the text. The history keeps
 * the ids of its messages unless `historyIds` is false too.
 */
export function story(params: { ids?: boolean; historyIds?: boolean } = {}) {
  const ids = params.ids ?? true;
  const historyIds = params.historyIds ?? ids;
  const [first, second] = ids ? [firstMessage(), secondMessage()] : [undefined, undefined];
  const [firstSaved, secondSaved] = historyIds
    ? [firstMessage(), secondMessage()]
    : [undefined, undefined];
  const main = mainId();
  const child = childId();
  const stream = new OldStream();

  stream
    .appendUpdate({ type: 'session_started', session: mainInfo() })
    .appendEvent({ session: main, body: loopBody.text('Hello'), messageId: first })
    .appendEvent({ session: main, body: loopBody.toolStarted('call_1'), messageId: first })
    .appendUpdate({ type: 'session_started', session: childInfo() })
    .appendEvent({ session: child, body: loopBody.text('child work'), messageId: first })
    .appendEvent({ session: child, body: doneBody(childInfo()), messageId: first })
    .appendUpdate({ type: 'session_ended', session: childInfo(endedAs('completed')) })
    .appendEvent({ session: main, body: loopBody.turnEnd(), messageId: first })
    .appendEvent({
      session: main,
      body: taskRunningBody({
        call: 'call_1',
        task: taskInfo({
          id: 'task_0',
          kind: 'agent',
          agentSessionId: child,
          callId: 'call_1',
          command: 'child',
          description: 'child',
        }),
        nodeId: 'old-child',
      }),
      messageId: first,
    })
    .appendTask({ type: 'task_started', session: main, task: taskInfo() })
    .appendTask({ type: 'task_ended', session: main, task: taskInfo(finishedTask(5)) })
    .appendEvent({ session: main, body: loopBody.text('run one'), messageId: first })
    .appendEvent({ session: main, body: doneBody(mainInfo()), messageId: first })
    .appendUpdate({ type: 'session_idle', session: mainInfo(idleAfter('completed')) });

  if (second) {
    stream.appendQueue({
      update: { type: 'prompt_started', messageId: second, text: 'second prompt', queued: [] },
      messageId: second,
    });
  } else {
    stream.appendQueue({ update: { type: 'queue_changed', queued: [] } });
  }

  stream
    .appendUpdate({ type: 'session_resumed', session: mainInfo() })
    .appendEvent({ session: main, body: loopBody.text('Bye'), messageId: second })
    .appendEvent({ session: main, body: doneBody(mainInfo()), messageId: second })
    .appendUpdate({ type: 'session_ended', session: mainInfo(endedAs('completed')) });

  const history = [
    userRecord({ seq: 0, content: 'first prompt', id: firstSaved, at: 1_005 }),
    assistantRecord({ seq: 1, content: 'one' }),
    userRecord({ seq: 2, content: 'second prompt', id: secondSaved, at: 1_135 }),
    assistantRecord({ seq: 3, content: 'two' }),
  ];

  return { entries: stream.entries, history };
}

/** `list` as the source a store reads: a new iterable of its entries on each call. */
export async function* replayOf<T>(list: readonly T[]): AsyncGenerator<T> {
  await Promise.resolve();
  yield* list;
}

/** Sources over `entries` and `history`, with a counter for the ids of new items, so a build is repeatable. */
export function sourcesOf(params: {
  entries: readonly LegacyStreamEntry[];
  history: readonly HistoryRecord[];
}): PreChannelSources {
  let minted = 0;

  return {
    conversation: { title: 'Old chat', modelId: storyModel(), effort: 'medium' },
    stream: () => replayOf(params.entries),
    history: () => replayOf(params.history),
    mintItemId: (): ItemId => itemIdOf((minted += 1)),
  };
}
