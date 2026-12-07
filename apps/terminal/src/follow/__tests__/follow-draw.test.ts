import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { ChatSession } from '../../chat/chat-session.service.js';
import { fakeChatConversation, hearAll } from '../../chat/testing/chat-session.fake.js';
import { feedItems, messageIdOf } from '../../chat/testing/feed-items.fake.js';
import type { ChatItem } from '../../transcript/transcript.types.js';
import { createChatLook } from '../../render/chat-look.utils.js';
import { Renderer } from '../../render/render.service.js';
import { defaultPalette } from '../../theme/palette.utils.js';
import { TranscriptSink } from '../../tui/transcript-sink.service.js';
import { FollowSession } from '../follow-session.service.js';

/** The rows as text, without styling. */
const plain = (rows: string[]) => stripVTControlCharacters(rows.join('\n'));

/** One run of an agent that is told its task: a reply, a call, an error and a nested sub-agent. */
function run(): ChatItem[] {
  const items = feedItems();

  return [
    items.prompt({ messageId: messageIdOf(1), text: 'Check the build' }),
    items.text('I will look at the build.\n'),
    items.toolStarted('c0', 'Run the build'),
    items.toolResult('c0', 'Run the build'),
    // The card comes from the tree before the call it stands at: both paths hold it for the call.
    items.card('started', { node: 'helper', title: 'Helper', spawnedBy: 'c1' }),
    items.taskRunning('c1', 'Start a helper'),
    items.card('ended', {
      node: 'helper',
      title: 'Helper',
      spawnedBy: 'c1',
      state: 'completed',
      outcome: 'completed',
    }),
    items.failedRun('the build broke', messageIdOf(1)),
    items.done('failed'),
  ];
}

/** The rows a view prints, which both screens' text lands on. */
function recordingView() {
  const rows: string[] = [];

  return {
    rows,
    view: {
      columns: 80,
      palette: defaultPalette,
      print: (line: string) => void rows.push(line),
      setLive: () => undefined,
      requestRender: () => undefined,
    },
  };
}

/** The rows the chat's session draws for `items`, with the user's message shown as the chat shows it. */
function chatRows(items: ChatItem[]): string[] {
  const { rows, view } = recordingView();
  const sink = new TranscriptSink(view);
  const session = new ChatSession({
    conversation: fakeChatConversation().conversation,
    renderer: new Renderer(sink.write, createChatLook({ palette: defaultPalette }), sink.reply),
    write: sink.write,
    onSend: (text) => sink.echo(text),
    onTurnEnd: (outcome) => sink.endTurn(outcome),
    onExit: () => undefined,
  });

  hearAll({ session, items });
  sink.flush();

  return rows;
}

/** The rows a follower of a sub-agent draws for the same `items`, through its own session. */
function followRows(items: ChatItem[]): string[] {
  const { rows, view } = recordingView();
  const sink = new TranscriptSink(view);
  const session = new FollowSession({
    renderer: new Renderer(sink.write, createChatLook({ palette: defaultPalette }), sink.reply),
    write: sink.write,
    hooks: {
      onEcho: (text) => sink.echo(text),
      onTurnEnd: (outcome) => sink.endTurn(outcome),
      onStatus: () => undefined,
      onNotice: (text) => sink.notice(text),
    },
  });

  for (const item of items) session.hear(item);
  sink.flush();

  return rows;
}

describe('a followed sub-agent and the chat draw alike', () => {
  it('draw the same rows for the same items: the task, the reply, a call, an error and a nested sub-agent', () => {
    const chat = chatRows(run());
    const follow = followRows(run());

    expect(follow).toEqual(chat);
    // Not an empty comparison: every kind of row is there.
    const text = plain(follow);

    expect(text).toContain('Check the build');
    expect(text).toContain('I will look at the build.');
    expect(text).toContain('Run the build');
    expect(text).toContain('Helper started');
    expect(text).toContain('the build broke');
  });

  it('shows the task first, as the user’s message, before anything the agent did', () => {
    const rows = followRows(run());
    const task = rows.findIndex((row) => row.includes('Check the build'));
    const reply = rows.findIndex((row) => row.includes('I will look at the build.'));

    expect(task).toBeGreaterThanOrEqual(0);
    expect(task).toBeLessThan(reply);
  });

  it('draws a nested sub-agent’s card after the call that started it, as the chat does', () => {
    const text = plain(followRows(run()));

    expect(text).toContain('running in background');
    expect(text.indexOf('Helper started')).toBeGreaterThan(text.indexOf('running in background'));
  });
});
