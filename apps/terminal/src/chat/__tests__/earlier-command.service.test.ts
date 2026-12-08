import { describe, expect, it } from 'vitest';
import type { Attached, AttachedEntry } from '@sheavly/client/attach/attach.types';
import { RefusedError } from '@sheavly/client/errors/client.errors';
import { agentEvent, agentOpened } from '@sheavly/client/testing/frames.fake';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { emptyTree } from '@sheavly/protocol/tree/tree.utils';
import { EarlierHistory } from '../earlier-history.service.js';
import { followAttached } from '../follow-attached.helper.js';
import { recordingChat } from '../testing/chat-session.fake.js';
import { messageIdOf } from '../testing/feed-items.fake.js';
import { parseChatInput } from '../chat.utils.js';

/**
 * The entry `n` of the main agent's channel: it says `text`, which a chat draws as the agent's. The
 * first entry of a channel is its `opened`, which says nothing.
 */
function saying(params: { n: number; text: string }): AttachedEntry {
  const entry = channelEntrySchema.parse(
    params.n === 0
      ? agentOpened('main')
      : agentEvent({
          name: 'main',
          n: params.n,
          event: { seq: params.n, type: 'text_delta', text: params.text },
        }),
  );

  return { entry, before: emptyTree(), after: emptyTree() };
}

// A live feed that stays open: one that ended would lose the feed and end the run these tests start.
async function* open(): AsyncGenerator<never> {
  yield* [];
  await new Promise<never>(() => undefined);
}

/** A replay of only the end of the history: the main agent's channel from entry 5, 5 entries before it. */
const tailed = (): Attached => ({
  truncated: true,
  notShown: 5,
  replay: [],
  tree: emptyTree(),
  earlierMainAgents: 0,
  earlier: new Map([['main', 's5']]),
  live: open(),
});

/** A chat that followed `tailed` with a conversation that loads `pages` in turn, noting what it was asked. */
async function chatOver(params: { pages: AttachedEntry[][]; refuse?: boolean }) {
  const chat = recordingChat();
  const told: string[] = [];
  const asked: string[][] = [];

  await followAttached({
    conversation: {
      attachChannels: () => Promise.resolve(tailed()),
      reopenStored: () => Promise.resolve(),
      loadEarlier: ({ earlier }) => {
        asked.push([...earlier.values()]);

        if (params.refuse) {
          return Promise.reject(
            new RefusedError({ status: 404, code: 'not_found', message: 'gone' }),
          );
        }

        const entries = params.pages.shift() ?? [];
        const first = entries[0]?.entry.cursor;

        return Promise.resolve({
          entries,
          earlier: new Map(first && first !== 's0' ? [['main', first]] : []),
        });
      },
    },
    session: chat.session,
    notice: (text) => told.push(text),
    signal: new AbortController().signal,
  });

  return { chat, told, asked };
}

describe('/earlier', () => {
  it('is a command that takes no arguments', () => {
    expect(parseChatInput('/earlier')).toEqual({ kind: 'earlier' });
    expect(parseChatInput('/earlier 5')).toMatchObject({ kind: 'usage' });
  });

  it('is offered, with the notice that says what is not shown, for a history the replay cut', async () => {
    const { told } = await chatOver({ pages: [] });

    expect(told).toEqual([
      '5 earlier items not shown',
      '/earlier loads the entries before these, a page at a time',
    ]);
  });

  it('draws the page before what is shown, then the next from where the last stopped, and says when it reached the start', async () => {
    const { chat, asked } = await chatOver({
      pages: [
        [saying({ n: 3, text: 'Third.' }), saying({ n: 4, text: 'Fourth.' })],
        [
          saying({ n: 0, text: '' }),
          saying({ n: 1, text: 'First.' }),
          saying({ n: 2, text: 'Second.' }),
        ],
      ],
    });

    chat.session.submit('/earlier');
    await chat.session.handled();

    expect(chat.output()).toContain('Third.');
    expect(chat.output()).toContain('2 earlier entries shown above (3 earlier left');

    chat.session.submit('/earlier');
    await chat.session.handled();

    // The second read goes on before the first entry the first page gave.
    expect(asked).toEqual([['s5'], ['s3']]);
    expect(chat.output()).toContain('First.');
    expect(chat.output()).toContain('that is the start');

    chat.session.submit('/earlier');
    await chat.session.handled();

    expect(chat.output()).toContain('There is no earlier history to load.');
    expect(asked).toHaveLength(2);
  });

  it('is taken back when the chat attaches again and the new replay holds the whole history', async () => {
    const { chat, asked } = await chatOver({ pages: [[saying({ n: 4, text: 'Fourth.' })]] });

    // The next attach of the same chat: nothing is left out, so what was offered is gone.
    await followAttached({
      conversation: {
        attachChannels: () =>
          Promise.resolve({ ...tailed(), truncated: false, earlier: new Map() }),
        reopenStored: () => Promise.resolve(),
        loadEarlier: () => Promise.reject(new Error('read a page of a replay that is gone')),
      },
      session: chat.session,
      notice: () => undefined,
      signal: new AbortController().signal,
    });
    chat.session.submit('/earlier');
    await chat.session.handled();

    expect(chat.output()).toContain('There is no earlier history to load.');
    expect(asked).toEqual([]);
  });

  it('does not draw a page of a history that was replaced while it was read', async () => {
    const chat = recordingChat();
    const page = Promise.withResolvers<{
      entries: AttachedEntry[];
      earlier: Map<string, string>;
    }>();

    const asked = Promise.withResolvers<undefined>();

    chat.session.earlier.offer(
      new EarlierHistory({
        earlier: new Map([['main', 's5']]),
        load: () => {
          asked.resolve(undefined);

          return page.promise;
        },
      }),
    );
    chat.session.submit('/earlier');
    await asked.promise;

    // A new attach replaces what is offered while the page is on its way.
    chat.session.earlier.offer(undefined);
    page.resolve({ entries: [saying({ n: 4, text: 'Stale.' })], earlier: new Map() });
    await chat.session.handled();

    expect(chat.output()).not.toContain('Stale.');
    expect(chat.output()).toContain('The history was replaced while that page was read');
  });

  it('is refused while a run goes, and reads nothing', async () => {
    const { chat, asked } = await chatOver({ pages: [[saying({ n: 4, text: 'Fourth.' })]] });

    chat.session.hear(chat.items.prompt({ messageId: messageIdOf(1), text: 'go' }));
    chat.session.submit('/earlier');
    await chat.session.handled();

    expect(chat.output()).toContain('A run is going');
    expect(asked).toEqual([]);
  });

  it('says why a page could not be read, and tries the same page again the next time', async () => {
    const { chat, asked } = await chatOver({ pages: [], refuse: true });

    chat.session.submit('/earlier');
    chat.session.submit('/earlier');
    await chat.session.handled();

    expect(chat.output()).toContain('✗');
    expect(asked).toEqual([['s5'], ['s5']]);
  });
});
