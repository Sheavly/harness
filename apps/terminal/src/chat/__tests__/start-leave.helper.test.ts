import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as session from '../../client/session.helper.js';
import { openSession } from '../../client/session.helper.js';
import { Renderer } from '../../render/render.service.js';
import { FAKE_CONVERSATION, fakeConversationDetails } from '../../testing/workbook-run.fake.js';
import type { Leave } from '../chat.types.js';
import { runTerminalChat } from '../start.helper.js';
import { liveSession } from '../testing/live-session.fake.js';

const mocks = vi.hoisted(() => ({
  lineChat: vi.fn(),
  /** What closing a conversation waits for first: nothing, unless a test holds it. */
  closing: vi.fn<() => Promise<undefined>>(() => Promise.resolve(undefined)),
  /** The plain views the chat is given: what it does to them is what these tests look at. */
  views: {
    panels: { list: () => '', show: () => '' },
    commitLive: vi.fn(),
    close: vi.fn(),
    showPromptOf: vi.fn(),
    abandon: vi.fn(),
  },
}));

vi.mock('../line-chat.helper.js', () => ({ runLineChat: mocks.lineChat }));
// These tests are about how the chat ends: the views follow a channel of their own, which they ignore.
vi.mock('../../tui/plain-views.helper.js', () => ({ startPlainViews: () => mocks.views }));
vi.mock('../../client/session.helper.js', async () => {
  const actual = await vi.importActual<typeof session>('../../client/session.helper.js');

  return {
    ...actual,
    openSession: vi.fn(),
    closeSession: async (params: Parameters<typeof actual.closeSession>[0]) => {
      await mocks.closing();

      return actual.closeSession(params);
    },
  };
});

const DETACHED = `→ detached from conversation ${FAKE_CONVERSATION} (resume with --resume ${FAKE_CONVERSATION}, end it with /close)\n`;

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  mocks.closing.mockImplementation(() => Promise.resolve(undefined));
  process.exitCode = undefined;
});

/**
 * `runTerminalChat` on a live fake conversation whose line chat is `chat`, which gets the
 * subscriptions' signal: what it wrote, what the conversation was asked, and how the process ended.
 */
async function chatOn(params: {
  attached: boolean;
  chat: (signal: AbortSignal | undefined) => Promise<Leave>;
}) {
  const live = await liveSession({ attached: params.attached });
  const written: string[] = [];
  const signals: (AbortSignal | undefined)[] = [];

  vi.spyOn(process.stdout, 'write').mockImplementation((text) => {
    written.push(String(text));

    return true;
  });

  const exit = vi.spyOn(process, 'exit').mockImplementation((() => undefined) as never);

  vi.mocked(openSession).mockResolvedValue({
    backend: live.backend,
    conversation: live.conversation,
    details: fakeConversationDetails('/work'),
    renderer: new Renderer(() => undefined),
    prompt: '',
    resumed: false,
  });
  mocks.lineChat.mockImplementation(({ signal }: { signal?: AbortSignal }) => {
    signals.push(signal);

    return params.chat(signal);
  });

  return {
    ...live,
    written,
    exits: () => exit.mock.calls.map(([code]) => code),
    signal: () => signals[0],
    run: () => runTerminalChat({ env: {}, args: [] }),
  };
}

describe('runTerminalChat: how the chat ends', () => {
  it('leaves the conversation as it is when the chat detaches, and the process ends as it does today', async () => {
    const chat = await chatOn({ attached: true, chat: () => Promise.resolve('detach') });

    await chat.run();

    expect(chat.calls()).toEqual([]);
    expect(chat.stops()).toBe(0);
    expect(chat.written).toEqual([DETACHED]);
    expect(chat.signal()?.aborted).toBe(true);
    expect(chat.exits()).toEqual([]);
    expect(process.exitCode).toBeUndefined();
  });

  it('closes the conversation when the chat closes it, and says it ended', async () => {
    const chat = await chatOn({ attached: true, chat: () => Promise.resolve('close') });

    await chat.run();

    expect(chat.calls()).toEqual(['closeConversation']);
    expect(chat.written).toEqual(['→ conversation ended\n']);
  });

  it('closes the conversation when the chat fails, as it did before leaving could detach', async () => {
    const chat = await chatOn({
      attached: true,
      chat: () => Promise.reject(new Error('the feed broke')),
    });

    await expect(chat.run()).rejects.toThrow('the feed broke');
    expect(chat.calls()).toEqual(['closeConversation']);
  });

  it.each([
    ['SIGHUP', 129],
    ['SIGTERM', 143],
  ] as const)(
    'detaches on %s and exits %i, with the conversation and its queue untouched',
    async (signal, code) => {
      const held = Promise.withResolvers<Leave>();
      const chat = await chatOn({ attached: true, chat: () => held.promise });
      const running = chat.run();

      await vi.waitFor(() => expect(chat.signal()).toBeDefined());
      process.emit(signal);
      await vi.waitFor(() => expect(chat.exits()).toEqual([code]));

      expect(chat.calls()).toEqual([]);
      expect(chat.stops()).toBe(0);
      expect(chat.signal()?.aborted).toBe(true);
      expect(chat.written).toEqual([DETACHED]);
      // The process ends at once, so the views the chat still owes are not printed if its input
      // ends after the signal (a closing terminal ends it).
      expect(mocks.views.abandon).toHaveBeenCalledTimes(1);

      held.resolve('detach');
      await running;
      // The chat ending after the signal says nothing more.
      expect(chat.written).toEqual([DETACHED]);
    },
  );

  it('abandons the views when the line chat forces a quit, and not when it ends by itself', async () => {
    const chat = await chatOn({ attached: true, chat: () => Promise.resolve('detach') });

    await chat.run();

    expect(mocks.views.abandon).not.toHaveBeenCalled();
    expect(mocks.views.close).toHaveBeenCalled();

    const [{ forceQuit }] = mocks.lineChat.mock.calls[0] as [{ forceQuit: () => Promise<void> }];

    await forceQuit();

    expect(mocks.views.abandon).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['SIGHUP', 129],
    ['SIGTERM', 143],
  ] as const)(
    'a %s during the last leave waits for that same leave, exits %i once and ignores a second signal',
    async (signal, code) => {
      const hold = Promise.withResolvers<undefined>();
      const chat = await chatOn({ attached: true, chat: () => Promise.resolve('close') });
      const before = [process.listenerCount('SIGHUP'), process.listenerCount('SIGTERM')];

      mocks.closing.mockReturnValue(hold.promise);

      const running = chat.run();

      // The chat has ended and the close is pending: the handlers must still be installed.
      await vi.waitFor(() => expect(mocks.closing).toHaveBeenCalled());
      process.emit(signal);
      process.emit('SIGTERM');
      process.emit('SIGHUP');
      expect(chat.exits()).toEqual([]);
      expect(chat.calls()).toEqual([]);

      hold.resolve(undefined);
      await running;
      await vi.waitFor(() => expect(chat.exits()).toEqual([code]));

      expect(chat.calls()).toEqual(['closeConversation']);
      expect(chat.written).toEqual(['→ conversation ended\n']);
      expect([process.listenerCount('SIGHUP'), process.listenerCount('SIGTERM')]).toEqual(before);
    },
  );

  it.each([true, false])(
    'tells the line chat a person types when stdin is a terminal (%s), whatever stdout is',
    async (stdinIsTerminal) => {
      const originals = [process.stdin, process.stdout].map((stream) =>
        Object.getOwnPropertyDescriptor(stream, 'isTTY'),
      );
      const chat = await chatOn({ attached: true, chat: () => Promise.resolve('detach') });

      Object.defineProperty(process.stdin, 'isTTY', { value: stdinIsTerminal, configurable: true });
      // One of the two a terminal, never both (the screen), and stdout one when stdin is not: the
      // case readline's own flag, which follows stdout, gets wrong.
      Object.defineProperty(process.stdout, 'isTTY', {
        value: !stdinIsTerminal,
        configurable: true,
      });

      try {
        await chat.run();
      } finally {
        for (const [index, stream] of [process.stdin, process.stdout].entries()) {
          const original = originals[index];

          if (original) Object.defineProperty(stream, 'isTTY', original);
          else Reflect.deleteProperty(stream, 'isTTY');
        }
      }

      expect(mocks.lineChat).toHaveBeenCalledWith(
        expect.objectContaining({ typed: stdinIsTerminal }),
      );
    },
  );

  it('stops a backend it started when the chat detaches, and says the conversation ended', async () => {
    const chat = await chatOn({ attached: false, chat: () => Promise.resolve('detach') });

    await chat.run();

    expect(chat.calls()).toEqual(['closeConversation']);
    expect(chat.stops()).toBe(1);
    expect(chat.written).toEqual(['→ conversation ended\n']);
  });

  it('never stops a backend it only connected to, whichever way the chat ends', async () => {
    const detached = await chatOn({ attached: true, chat: () => Promise.resolve('detach') });

    await detached.run();

    const closed = await chatOn({ attached: true, chat: () => Promise.resolve('close') });

    await closed.run();

    expect([detached.stops(), closed.stops()]).toEqual([0, 0]);
  });
});
