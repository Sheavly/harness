import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ChatSession } from '../../chat/chat-session.service.js';
import { fakeChatConversation } from '../../chat/testing/chat-session.fake.js';
import { feedItems, messageIdOf } from '../../chat/testing/feed-items.fake.js';
import { FollowSession } from '../../follow/follow-session.service.js';
import { sinkFollowHooks } from '../../follow/testing/follow-hooks.fake.js';
import type { ShellMark } from '../../marks/marks.types.js';
import { createChatLook } from '../../render/chat-look.utils.js';
import { Renderer } from '../../render/render.service.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { defaultPalette } from '../../theme/palette.utils.js';
import type { ChatItem } from '../../transcript/transcript.types.js';
import { TranscriptSink } from '../transcript-sink.service.js';

const FIRST = messageIdOf(1);
const SECOND = messageIdOf(2);

/** A screen's sink on a recording view, with its renderer. */
function screen() {
  const printed: { line: string; mark: ShellMark | undefined }[] = [];
  const view = {
    print: (line: string, mark?: ShellMark) => void printed.push({ line, mark }),
    columns: 60,
    palette: defaultPalette,
    requestRender: () => undefined,
    setLive: () => undefined,
  };
  const sink = new TranscriptSink(view);
  const renderer = new Renderer(
    sink.write,
    createChatLook({ palette: defaultPalette }),
    sink.reply,
  );

  return {
    sink,
    renderer,
    rows: () => printed.map(({ line }) => stripVTControlCharacters(line)),
    marks: () => printed.map(({ mark }) => mark),
  };
}

/** The chat, wired to a sink as `screen-chat.helper.ts` wires it. */
function chat() {
  const { sink, renderer, rows, marks } = screen();
  const session = new ChatSession({
    conversation: fakeChatConversation().conversation,
    renderer,
    write: sink.write,
    onSend: (text) => sink.echo(text),
    onTurnEnd: (outcome) => sink.endTurn(outcome),
    onBusy: (busy) => {
      if (!busy) sink.endRun();
    },
    onExit: () => undefined,
  });

  return {
    session,
    sink,
    rows,
    marks,
    hear: (...items: ChatItem[]) => items.forEach((item) => session.hear(item)),
  };
}

/** A follower of a sub-agent, wired to a sink as `run-follow.helper.ts` wires it. */
function follower() {
  const { sink, renderer, rows, marks } = screen();
  const session = new FollowSession({
    renderer,
    write: sink.write,
    hooks: sinkFollowHooks(sink),
  });

  return { rows, marks, hear: (...items: ChatItem[]) => items.forEach((i) => session.hear(i)) };
}

/** What sits under the last row that shows something: the rows the footer comes after. */
function under(rows: string[]): string[] {
  return rows.slice(rows.findLastIndex((row) => row !== '') + 1);
}

const finishedTask = {
  id: 't1',
  callId: 'c3',
  command: 'x',
  description: 'x',
  kind: 'command',
  startedAt: 1000,
  endedAt: 2000,
  status: 'completed',
  exitCode: 0,
  output: 'done',
};

describe('exactly one blank row under the last reply of a run, whatever started the run', () => {
  it('a message the user sent', () => {
    const { hear, rows } = chat();
    const feed = feedItems();

    hear(feed.prompt({ messageId: FIRST, text: 'go' }), feed.text('Done.'), feed.done());

    expect(rows().slice(-2)).toEqual(['▎ Done.', '']);
  });

  it('a wake by a finished task, after a run that said it was waiting', () => {
    const { hear, rows, marks } = chat();
    const feed = feedItems();

    hear(
      feed.prompt({ messageId: FIRST, text: 'go' }),
      feed.text('Still running, waiting.'),
      feed.done(),
      feed.event({ seq: 0, type: 'task_completed', task: finishedTask } as never),
      feed.wake(FIRST),
      feed.text('Finished.\n\n- a\n- b'),
      feed.done(),
    );

    expect(under(rows())).toEqual(['']);
    expect(rows().slice(-3)).toEqual(['- a', '- b', '']);
    // A wake closes no turn: the only end marks are the first run's.
    expect(marks().filter((mark) => mark === 'done')).toHaveLength(1);
  });

  it('a wake whose reply has no newline, a blank line, or a code block at its end', () => {
    for (const reply of ['Finished.', 'Finished.\n', 'Finished.\n\n', 'x\n\n```ts\nlet a;\n```']) {
      const { hear, rows } = chat();
      const feed = feedItems();

      hear(feed.wake(FIRST), feed.text(reply), feed.done());

      expect(under(rows())).toEqual(['']);
    }
  });

  it('a queued message that runs after another', () => {
    const { hear, rows } = chat();
    const feed = feedItems();

    hear(
      feed.prompt({ messageId: FIRST, text: 'one' }),
      feed.text('First.'),
      feed.done(),
      feed.prompt({ messageId: SECOND, text: 'two' }),
      feed.text('Second.'),
      feed.done(),
    );

    // The second message opens with the first run's blank row: it is not added a second time.
    expect(rows().slice(-6)).toEqual(['▎ First.', '', '› two', '', '▎ Second.', '']);
  });

  it('a run stopped in the middle of its reply', () => {
    const { hear, session, rows } = chat();
    const feed = feedItems();

    hear(feed.prompt({ messageId: FIRST, text: 'go' }), feed.text('half a sen'));
    session.stop();
    hear(feed.done('interrupted'));

    // The notice that it stopped ends the run: one blank sits between it and the reply, and the
    // session's own line break follows it.
    expect(rows().slice(-4)).toEqual(['▎ half a sen', '', '  ■ stopped', '']);
  });

  it('a woken run that is stopped, and one that fails', () => {
    const stopped = chat();
    const failed = chat();
    const feed = feedItems();

    stopped.hear(feed.wake(FIRST), feed.text('half a sen'));
    stopped.session.stop();
    stopped.hear(feed.done('interrupted'));
    failed.hear(
      feed.wake(FIRST),
      feed.text('Almost.'),
      feed.failedRun('boom'),
      feed.done('failed'),
    );

    expect(stopped.rows()).toEqual(['▎ half a sen', '', '  ■ stopped']);
    expect(failed.rows().slice(0, 2)).toEqual(['▎ Almost.', '']);
  });

  it('a run that fails after its reply', () => {
    const { hear, rows, marks } = chat();
    const feed = feedItems();

    hear(feed.prompt({ messageId: FIRST, text: 'go' }), feed.text('Almost.'), feed.done('failed'));

    expect(rows().slice(-2)).toEqual(['▎ Almost.', '']);
    expect(marks().at(-1)).toBe('failed');
  });

  it('a run lost without its done, and the lost feed', () => {
    const { hear, session, rows } = chat();
    const feed = feedItems();

    hear(feed.wake(FIRST), feed.text('Cut off.'));
    session.endLostRun();

    expect(under(rows())).toEqual(['']);
  });

  it('adds nothing under a run that ended with a step', () => {
    const { hear, rows } = chat();
    const feed = feedItems();

    hear(
      feed.wake(FIRST),
      itemFeed.toolDone({ n: 1, callId: 'c1', description: 'Step 1' }),
      feed.done(),
    );

    expect(under(rows())).toEqual([]);
  });

  it('the same rows a character at a time as all at once', () => {
    const whole = chat();
    const pieces = chat();
    const reply = 'Finished.\n\n- a\n- b';

    const feed = feedItems();

    whole.hear(feed.wake(FIRST), feed.text(reply), feed.done());
    pieces.hear(feed.wake(FIRST));
    for (const character of reply) pieces.hear(feed.text(character));
    pieces.hear(feed.done());

    expect(pieces.rows()).toEqual(whole.rows());
    expect(under(pieces.rows())).toEqual(['']);
  });

  it('does not double the blank when the next message arrives, and the message opens with it', () => {
    const { hear, sink, rows, marks } = chat();
    const feed = feedItems();

    hear(feed.wake(FIRST), feed.text('Finished.'), feed.done());
    sink.echo('next');

    expect(rows().slice(-4)).toEqual(['▎ Finished.', '', '› next', '']);
    expect(marks().slice(-2)).toEqual(['prompt', 'output']);
  });
});

describe('a followed sub-agent', () => {
  it('ends a woken run and a prompted run each with one blank row', () => {
    const woken = follower();
    const prompted = follower();
    const feed = feedItems();

    woken.hear(feed.wake(FIRST), feed.text('Report.'), feed.done());
    prompted.hear(feed.prompt({ messageId: FIRST, text: 'task' }), feed.text('Report.'));
    prompted.hear(feed.done());

    expect(under(woken.rows())).toEqual(['']);
    expect(under(prompted.rows())).toEqual(['']);
  });

  it('ends a run that fails after its reply the same way', () => {
    const { hear, rows } = follower();
    const feed = feedItems();

    hear(
      feed.prompt({ messageId: FIRST, text: 'task' }),
      feed.text('Almost.'),
      feed.done('failed'),
    );

    expect(under(rows())).toEqual(['']);
  });
});
