import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatItem } from '../../transcript/transcript.types.js';
import type { RemoteConversation } from '../../client/conversation.service.js';
import { Renderer } from '../../render/render.service.js';
import { startPlainViews } from '../../tui/plain-views.helper.js';
import { textRoot } from '../../testing/views-footer.fake.js';
import { fakeViewsWatcher } from '../../testing/views-watcher.fake.js';
import { NO_VIEWS_SAID } from '../chat.constants.js';
import type { PlainViews } from '../chat.types.js';
import { runLineChat } from '../line-chat.helper.js';
import { trackOpenLine } from '../open-line.helper.js';
import { fakeChatConversation } from '../testing/chat-session.fake.js';
import { feedItems, messageIdOf } from '../testing/feed-items.fake.js';
import { lineChatDetails } from '../testing/line-chat.fake.js';

const mocks = vi.hoisted(() => ({ input: vi.fn() }));

vi.mock('node:readline/promises', () => ({ createInterface: mocks.input }));

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.clearAllMocks();
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/**
 * The real line chat and chat session over private streams, the way `runTerminalChat` builds them:
 * output tracked for an open line and a plain renderer that writes to it. `views` is made from the
 * conversation's views feed as the test wants them (`watcher`), or not given. `hear` is the
 * transcript feed's `onItem`; `aborted` says whether the chat's subscriptions had ended when the
 * views were closed.
 */
async function lineChatWith(
  params: {
    /** `'plain'`: the chat is given the plain views of the conversation; none: it is given none. */
    views?: 'plain';
    watcher?: ReturnType<typeof fakeViewsWatcher>;
    firstPrompt?: string;
    endInput?: boolean;
    /** Readline's own terminal mode, which follows stdout: the prompt is then cleared, not followed by a line break. */
    terminal?: boolean;
  } = {},
) {
  const source = new PassThrough();
  const output = new PassThrough();
  const input = createInterface({ input: source, output, terminal: params.terminal ?? false });
  // Everything the user would see, in order: what the prompt and the chat write go to one stream.
  const onScreen: string[] = [];

  output.on('data', (chunk: Buffer) => onScreen.push(String(chunk)));
  const watcher = params.watcher ?? fakeViewsWatcher();
  const written: string[] = [];
  const tracked = trackOpenLine((text) => {
    written.push(text);
    output.write(text);
  });
  const fake = fakeChatConversation();
  let hear: (item: ChatItem) => void = () => undefined;
  let subscriptions: AbortSignal | undefined;
  const conversation = {
    ...fake.conversation,
    watchTranscript: vi.fn(
      (watching: { onItem: (item: ChatItem) => void; signal: AbortSignal }) => {
        hear = watching.onItem;
        subscriptions = watching.signal;

        return Promise.resolve({ ended: new Promise<void>(() => undefined) });
      },
    ),
  };
  const aborted: boolean[] = [];
  const views: PlainViews | undefined = params.views
    ? startPlainViews({ watch: watcher.watch, write: tracked.write, lineOpen: tracked.open })
    : undefined;
  const closing: PlainViews | undefined = views && {
    ...views,
    close: () => {
      aborted.push(subscriptions?.aborted ?? false);
      views.close();
    },
  };

  mocks.input.mockReturnValue(input);
  cleanups.push(() => {
    input.close();
    source.destroy();
    output.destroy();
  });

  if (params.endInput) source.end();

  const running = runLineChat({
    conversation: conversation as unknown as RemoteConversation,
    details: lineChatDetails,
    renderer: new Renderer(tracked.write),
    write: tracked.write,
    firstPrompt: params.firstPrompt,
    forceQuit: () => Promise.resolve(),
    typed: false,
    track: () => undefined,
    ...(closing && { views: closing }),
    output,
  });

  await vi.waitFor(() => expect(subscriptions).toBeDefined());

  return {
    running,
    watcher,
    source,
    fake,
    text: () => written.join(''),
    /** The prompt and the chat's text together, as a terminal shows them. */
    screen: () => onScreen.join(''),
    aborted: () => aborted,
    hear: (...items: ChatItem[]) => items.forEach((item) => hear(item)),
    type: async (line: string) => {
      source.write(`${line}\n`);
      await settle();
    },
  };
}

/** An escape sequence of the three kinds `terminalLines` follows: cursor to a column, erase. */
const ESCAPE = new RegExp(`^${String.fromCharCode(27)}\\[(\\d*)([GKJ])`, 'u');

/**
 * The lines a terminal shows after `raw` was written to it: line breaks, a carriage return, the
 * cursor to a column (`ESC [ n G`), and the erase of what follows the cursor (`ESC [ 0 J`, `ESC [ 0 K`)
 * or of the whole line (`ESC [ 2 K`), which is what readline and the chat write.
 */
function terminalLines(raw: string): string[] {
  const lines = [''];
  let column = 0;
  let at = 0;

  while (at < raw.length) {
    const escape = ESCAPE.exec(raw.slice(at));
    const last = lines.length - 1;

    if (escape) {
      const [whole = '', count = '', kind = ''] = escape;

      if (kind === 'G') column = Math.max(0, Number(count || '1') - 1);
      else if (count === '2') lines[last] = '';
      else lines[last] = (lines[last] ?? '').slice(0, column);

      at += whole.length;
      continue;
    }

    const character = raw.charAt(at);

    at += 1;

    if (character === '\n') {
      lines.push('');
      column = 0;
    } else if (character === '\r') {
      column = 0;
    } else {
      const line = lines[last] ?? '';

      lines[last] = `${line.slice(0, column)}${character}${line.slice(column + 1)}`;
      column += 1;
    }
  }

  return lines;
}

/** The view `build` was printed with `text` under it, and no row has the prompt in front of it. */
function expectBlockOnItsOwnLine(lines: string[], text: string) {
  expect(lines.join('\n')).not.toContain('› ⬡');
  expect(lines).toContain('⬡ build');
  expect(lines).toContain(`  ${text}`);
}

const FIRST = messageIdOf(1);

/** One run of the prompt `go`, its reply split in two, as the feed delivers it (`done` ends it). */
function run() {
  const items = feedItems();

  return {
    items,
    start: [items.prompt({ messageId: FIRST, text: 'go' }), items.text('Here is ')],
    rest: [items.text('the reply.')],
    done: items.done(),
  };
}

describe('the plain line chat with views', () => {
  it('writes the same bytes as before for a conversation that has no views, whether the feed is empty or unsupported', async () => {
    const scripted = async (params: Parameters<typeof lineChatWith>[0]) => {
      const chat = await lineChatWith({ ...params, endInput: true, firstPrompt: 'go' });

      const script = run();

      chat.hear(...script.start, ...script.rest, script.done);
      await chat.running;

      return chat.text();
    };
    const before = await scripted({});

    // The bytes of the chat before it had views at all, written out, not taken from the new code.
    expect(before).toBe(
      '→ /help for help, /exit or Ctrl+D to leave, /close to end the conversation\n\n' +
        'Here is the reply.[completed · 3 events · reasoning items kept: 0]\n\n',
    );
    expect(await scripted({ views: 'plain' })).toBe(before);
    expect(
      await scripted({ views: 'plain', watcher: fakeViewsWatcher({ unsupported: true }) }),
    ).toBe(before);
  });

  it('prints a view once the run ends, after the reply and on a line of its own', async () => {
    const chat = await lineChatWith({ views: 'plain', firstPrompt: 'go' });

    const script = run();

    chat.hear(...script.start, ...script.rest);
    chat.watcher.put({ root: textRoot('build output'), key: 'build' });
    await settle();

    expect(chat.text()).not.toContain('build output');

    chat.hear(script.done);
    await settle();

    const text = chat.text();

    expect(text.match(/build output/g)).toHaveLength(1);
    expect(text.indexOf('build output')).toBeGreaterThan(text.indexOf('the reply.'));
    expect(text).toContain('\n⬡ build\n  build output\n');

    chat.source.end();
    await chat.running;
  });

  it('does not write a view into the middle of a reply that is streaming', async () => {
    const chat = await lineChatWith({ views: 'plain', firstPrompt: 'go' });

    const script = run();

    chat.hear(...script.start);
    chat.watcher.put({ root: textRoot('build output'), key: 'build' });
    await settle();
    chat.watcher.remove('build');
    // A removed view is written on the footer's next tick, not at once.
    await vi.waitFor(() => expect(chat.text()).toContain('build output'));

    expect(chat.text()).toContain('Here is \n⬡ build\n  build output\n');

    chat.hear(...script.rest, script.done);
    chat.source.end();
    await chat.running;
  });

  it('prints the views left live when the input ends with no one typing, before the subscriptions end', async () => {
    const watcher = fakeViewsWatcher();
    // The views of a conversation that ran before: live when the chat starts, no run to end.
    const chat = await lineChatWith({ views: 'plain', watcher });

    watcher.put({ root: textRoot('left live'), key: 'build' });

    expect(chat.text()).not.toContain('left live');

    // The input ends after the view is live, not before: nothing here waits for a timer.
    chat.source.end();
    await expect(chat.running).resolves.toBe('close');

    expect(chat.text().match(/left live/g)).toHaveLength(1);
    expect(chat.aborted()).toEqual([false]);
  });

  it('prints the views that are live when the chat is left', async () => {
    const chat = await lineChatWith({ views: 'plain' });

    chat.watcher.put({ root: textRoot('still running'), key: 'build' });
    await settle();
    await chat.type('/exit');
    await expect(chat.running).resolves.toBe('detach');

    expect(chat.text().match(/still running/g)).toHaveLength(1);
    expect(chat.aborted()).toEqual([false]);
  });

  it('answers /views with the panels, and says so when there are none or the panel is unknown', async () => {
    const chat = await lineChatWith({ views: 'plain' });

    await chat.type('/views');

    expect(chat.text()).toContain('No panels.');

    chat.watcher.put({
      root: textRoot('notes body'),
      key: 'notes',
      surface: 'panel',
      extra: { title: 'Notes' },
    });
    await settle();
    await chat.type('/views');
    await chat.type('/views notes');
    await chat.type('/views nope');

    const text = chat.text();

    expect(text).toContain('Panels (1):');
    expect(text).toContain('⬡ build — Notes [notes]');
    expect(text).toContain('notes body');
    expect(text).toMatch(/no panel/i);
    expect(text).not.toContain('\u001b');
    // A panel is drawn on demand, never printed as a view of the run.
    expect(text.match(/notes body/g)).toHaveLength(1);

    await chat.type('/exit');
    await chat.running;
  });

  it('still says there are no views where the chat is given none', async () => {
    const chat = await lineChatWith();

    await chat.type('/views');

    expect(chat.text()).toContain(NO_VIEWS_SAID);

    await chat.type('/exit');
    await chat.running;
  });

  it('writes no escape or control but the line break, whatever the views and the panels say', async () => {
    const chat = await lineChatWith({ views: 'plain' });
    const hostile = `\u001b[2K\u001b]0;pwned\u0007\u009b2K\u202Ex${'\u0301'.repeat(12)}\u3164`;

    chat.watcher.put({ root: textRoot(hostile), key: 'build' });
    chat.watcher.put({
      root: textRoot(hostile),
      key: 'notes',
      surface: 'panel',
      extra: { title: hostile },
    });
    await settle();
    await chat.type('/views 1');
    await chat.type('/exit');
    await chat.running;

    // The view was printed (when the chat was left), so the check below has text to check.
    expect(chat.text()).toContain('⬡ build');
    expect(chat.text().replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
  });
});

describe('the plain line chat with views, while its prompt shows', () => {
  /** A view comes and goes once the prompt shows; resolves with the screen as it was before it. */
  async function viewComesAndGoes(chat: Awaited<ReturnType<typeof lineChatWith>>) {
    await vi.waitFor(() => expect(chat.screen()).toContain('› '));

    const before = chat.screen();

    chat.watcher.put({ root: textRoot('build output'), key: 'build' });
    chat.watcher.remove('build');
    await vi.waitFor(() => expect(chat.screen()).toContain('build output'));

    return before;
  }

  it('starts a block on a line after the prompt, not on the prompt line', async () => {
    const chat = await lineChatWith({ views: 'plain' });

    await viewComesAndGoes(chat);

    expect(chat.screen()).not.toContain('› ⬡');
    expect(chat.screen()).toContain('› \n⬡ build\n  build output\n');

    await chat.type('/exit');
    await chat.running;
  });

  it('clears the prompt on a terminal, writes the block and draws the prompt again', async () => {
    const chat = await lineChatWith({ views: 'plain', terminal: true });
    const promptsBefore = (await viewComesAndGoes(chat)).split('› ').length;

    // The cursor went to the start of the line and the line was erased, both before the block.
    expect(chat.screen()).toContain('\u001b[1G\u001b[2K⬡ build');
    expect(terminalLines(chat.screen()).join('\n')).not.toContain('› ⬡');
    expect(chat.screen().split('› ').length).toBeGreaterThan(promptsBefore);

    await chat.type('/exit');
    await chat.running;
  });

  /** A chat on a terminal whose first prompt's run has begun and has said the first words of its reply. */
  async function streamingOnATerminal() {
    const chat = await lineChatWith({ views: 'plain', terminal: true, firstPrompt: 'go' });
    const script = run();

    chat.hear(...script.start);

    return { chat, script };
  }

  /** The lines of a terminal after what was written to it, and a view live that the chat then leaves. */
  async function leavingWithAViewLive(
    leave: (chat: Awaited<ReturnType<typeof lineChatWith>>) => Promise<void>,
  ) {
    const chat = await lineChatWith({ views: 'plain', terminal: true });

    await vi.waitFor(() => expect(chat.screen()).toContain('› '));
    chat.watcher.put({ root: textRoot('live at exit'), key: 'build' });
    await leave(chat);
    await expect(chat.running).resolves.toBe('detach');

    return terminalLines(chat.screen());
  }

  it('prints a view that is live on /exit on a line of its own, not after the prompt that is redrawn', async () => {
    const lines = await leavingWithAViewLive((chat) => chat.type('/exit'));

    expectBlockOnItsOwnLine(lines, 'live at exit');
  });

  it('prints it so on the first Ctrl+C at an idle prompt too', async () => {
    const lines = await leavingWithAViewLive(async (chat) => {
      chat.source.write('\u0003');
      await settle();
    });

    expectBlockOnItsOwnLine(lines, 'live at exit');
  });

  it('prints a view that is live when the run is stopped with Ctrl+C on a line of its own', async () => {
    const { chat, script } = await streamingOnATerminal();

    chat.watcher.put({ root: textRoot('live at stop'), key: 'build' });
    chat.source.write('\u0003');
    await settle();
    chat.hear(script.items.done('interrupted'));
    await vi.waitFor(() => expect(chat.screen()).toContain('live at stop'));

    expectBlockOnItsOwnLine(terminalLines(chat.screen()), 'live at stop');

    await chat.type('/exit');
    await chat.running;
  });

  it('lets a reply go on below a block printed in the middle of it, with no prompt drawn for it to follow', async () => {
    const { chat, script } = await streamingOnATerminal();

    chat.watcher.put({ root: textRoot('mid view'), key: 'build' });
    chat.watcher.remove('build');
    await vi.waitFor(() => expect(chat.screen()).toContain('mid view'));
    chat.hear(...script.rest, script.done);
    await settle();

    const lines = terminalLines(chat.screen());

    expect(lines).toContain('  mid view');
    expect(lines.some((line) => line.startsWith('the reply.'))).toBe(true);
    expect(lines.some((line) => line.startsWith('› the reply.'))).toBe(false);

    await chat.type('/exit');
    await chat.running;
  });

  it('starts what /views says on a line of its own while a reply streams', async () => {
    const chat = await lineChatWith({ views: 'plain', firstPrompt: 'go' });
    const script = run();

    chat.hear(...script.start);
    await chat.type('/views');

    expect(chat.text()).toContain('Here is \nNo panels.');

    chat.hear(...script.rest, script.done);
    await chat.type('/exit');
    await chat.running;
  });
});
