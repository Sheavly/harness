import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminalBell } from '../../bell/bell.service.js';
import { ChatSession } from '../../chat/chat-session.service.js';
import { followAttached } from '../../chat/follow-attached.helper.js';
import {
  HISTORY,
  attachableOver,
  before,
  historyFrames,
} from '../../chat/testing/attached-history.fake.js';
import { fakeChatConversation } from '../../chat/testing/chat-session.fake.js';
import { feedItems, messageIdOf } from '../../chat/testing/feed-items.fake.js';
import { Renderer } from '../../render/render.service.js';
import { ReplayQuiet } from '../replay-quiet.service.js';

const BELL = '\u0007';
/** What the live feed tells the chat after the replay. */
const live = feedItems();

/**
 * A chat wired as the screen wires it: the bell follows a turn, and the status is refreshed at the
 * end of each run unless a replay is being drawn. Everything it was told is recorded.
 */
function screenLike() {
  const rung: string[] = [];
  const echoed: string[] = [];
  const queues: (readonly string[])[] = [];
  const refreshes: string[] = [];
  const bell = new TerminalBell({ enabled: true, write: (text) => rung.push(text) });
  const quiet = new ReplayQuiet({ bell, refresh: () => refreshes.push('after the replay') });
  const written: string[] = [];
  const session = new ChatSession({
    conversation: fakeChatConversation().conversation,
    renderer: new Renderer((text) => written.push(text)),
    write: (text) => written.push(text),
    onSend: (text) => {
      bell.startTurn();
      echoed.push(text);
    },
    onReplyComplete: () => bell.replyCompleted(),
    onTurnEnd: () => bell.finishTurn(),
    onQueue: (queue) => queues.push(queue),
    onTools: (tools) => bell.watchTools(tools),
    onBusy: (busy) => {
      if (!busy && !quiet.replaying) refreshes.push('run end');
    },
    onExit: () => undefined,
  });

  return { session, quiet, bell, rung, echoed, queues, refreshes, output: () => written.join('') };
}

/** Replays `replayed` into `chat`, with the rest of the stream held open until the test is done. */
async function replay(params: {
  chat: ReturnType<typeof screenLike>;
  replayed: typeof HISTORY;
  afterReplay?: () => Promise<void>;
}) {
  const { chat, replayed, afterReplay } = params;
  const { conversation } = attachableOver(historyFrames({ replayed }));

  await followAttached({
    conversation,
    session: chat.session,
    notice: () => undefined,
    quiet: chat.quiet,
    ...(afterReplay && { afterReplay }),
    signal: new AbortController().signal,
  });
}

describe('what a replay turns off', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('never rings the bell for what already happened, though a reply completed in it', async () => {
    const chat = screenLike();

    await replay({ chat, replayed: HISTORY });

    expect(chat.output()).toContain('Done.');
    expect(chat.rung).toEqual([]);
  });

  it('echoes the user’s message once, from the run that answered it, and nothing else', async () => {
    const chat = screenLike();

    await replay({ chat, replayed: HISTORY });

    expect(chat.echoed).toEqual(['first']);
  });

  it('refreshes the status once, after the replay, and not at each run’s end', async () => {
    const chat = screenLike();

    await replay({ chat, replayed: HISTORY });

    expect(chat.refreshes).toEqual(['after the replay']);
  });

  it('rings for a live reply after the replay, as it does when the chat was there', async () => {
    const chat = screenLike();

    await replay({ chat, replayed: HISTORY });
    chat.session.hear(live.prompt({ messageId: messageIdOf(9), text: 'again' }));
    chat.session.hear(live.done());

    expect(chat.rung).toEqual([BELL]);
    expect(chat.refreshes).toEqual(['after the replay', 'run end']);
  });

  it('rings for an approval that is asked after the replay, once it has waited', async () => {
    const chat = screenLike();

    await replay({ chat, replayed: before(9) });
    chat.bell.requestApproval('a-9');
    await vi.advanceTimersByTimeAsync(1000);

    expect(chat.rung).toEqual([BELL]);
  });

  it('starts the approvals after the last replayed row, and its pending approval rings once', async () => {
    const chat = screenLike();
    let drawnWhenAsked = '';

    await replay({
      chat,
      replayed: HISTORY,
      afterReplay: () => {
        // What the approvals watcher does at its start: asks the snapshot's pending approval.
        drawnWhenAsked = chat.output();
        chat.bell.requestApproval('pending');

        return Promise.resolve();
      },
    });
    await vi.advanceTimersByTimeAsync(1000);

    expect(drawnWhenAsked).toContain('Done.');
    // Asked before anything the live feed says (its end is drawn after the replay).
    expect(drawnWhenAsked).not.toContain('lost the live feed');
    expect(chat.rung).toEqual([BELL]);
  });

  it('keeps a run that goes on past the replay a turn, so its end rings', async () => {
    const chat = screenLike();

    // Up to the tool call: the run has not ended when the replay does.
    await replay({ chat, replayed: before(6) });
    expect(chat.rung).toEqual([]);
    chat.session.hear(live.done());

    expect(chat.rung).toEqual([BELL]);
  });

  it('shows the queue as the backend’s own read says it, after the replay', async () => {
    const chat = screenLike();

    await replay({ chat, replayed: HISTORY });
    chat.session.restoreQueued(['later']);

    expect(chat.queues.at(-1)).toEqual(['later']);
    expect(chat.session.queued).toEqual(['later']);
  });
});
