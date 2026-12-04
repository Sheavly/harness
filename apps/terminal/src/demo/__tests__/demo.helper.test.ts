import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { closeSession, openSession } from '../../client/session.helper.js';
import { Renderer } from '../../render/render.service.js';
import { SAME_KEYPRESS_MS } from '../../render/render.constants.js';
import { backendOver, openOnFake } from '../../testing/remote-conversation.fake.js';
import type { BackendWorld } from '../../testing/testing.types.js';
import { backendWorld, replyItem, startedOnMain } from '../../testing/workbook-backend.fake.js';
import { fakeConversationDetails } from '../../testing/workbook-run.fake.js';
import { runDemo } from '../demo.helper.js';

vi.mock('../../client/session.helper.js', () => ({ openSession: vi.fn(), closeSession: vi.fn() }));

const clock = useFixedClock();
const promptBody = z.object({ text: z.string() });

/**
 * The demo, with a conversation on a fake backend whose channels tell what `onPrompt` writes to
 * them when the prompt arrives and `onStop` when it is stopped. The session is the real client's,
 * drawn by a real renderer, so what the demo prints is what the channels say.
 */
async function demo(params: {
  onPrompt?: (world: BackendWorld, text: string) => void;
  onStop?: (world: BackendWorld) => void;
}) {
  const source = new EventEmitter();
  const exit = vi.fn<(code: number) => void>();
  const write = vi.fn<(text: string) => void>();
  const world = backendWorld();
  const { conversation, server } = await openOnFake({
    tree: world.tree,
    nodes: world.nodes,
    handlers: {
      sendPrompt: ({ body }) => {
        params.onPrompt?.(world, promptBody.parse(body).text);

        return startedOnMain();
      },
      stopPrompt: () => {
        params.onStop?.(world);

        return undefined;
      },
    },
  });

  vi.mocked(openSession).mockResolvedValue({
    backend: backendOver(server),
    conversation,
    details: fakeConversationDetails('/work'),
    renderer: new Renderer((text) => write(text)),
    prompt: 'hello',
    resumed: false,
  });
  vi.mocked(closeSession).mockResolvedValue(undefined);

  return {
    source,
    exit,
    write,
    world,
    server,
    run: () => runDemo({ env: {}, args: [], write, source, exit }),
    press: () => source.emit('SIGINT'),
    printed: () => write.mock.calls.map(([text]) => text).join(''),
  };
}

describe('runDemo', () => {
  it('draws the run from the conversation’s channels, as the chat draws it, and exits 0', async () => {
    const chat = await demo({
      onPrompt: (world, text) => {
        world.start(text);
        world.main.item({ item: replyItem({ n: 1, text: 'The project is called Sheavly.' }) });
        world.finish();
      },
    });

    await expect(chat.run()).resolves.toBe(0);
    expect(chat.printed()).toContain('The project is called Sheavly.');
    expect(chat.printed()).toContain('completed');
    expect(closeSession).toHaveBeenCalledOnce();

    // It followed channels and sent the prompt: no stream of the conversation was opened.
    const asked = chat.server.calls.map(({ name }) => name);

    expect(asked).toContain('streamChannels');
    expect(asked).toContain('sendPrompt');
    expect(asked).not.toContain('streamConversation');
  });

  it('exits 1, saying why, when the run fails', async () => {
    const chat = await demo({
      onPrompt: (world, text) => {
        world.start(text);
        world.fail('provider down');
      },
    });

    await expect(chat.run()).resolves.toBe(1);
    expect(chat.printed()).toContain('✗ Run failed: ');
    expect(chat.printed()).toContain('provider down');
    expect(closeSession).toHaveBeenCalledOnce();
  });

  it('stops the prompt on Ctrl+C, exits 130 and still ends the session', async () => {
    const chat = await demo({
      onPrompt: (world, text) => world.start(text),
      // The backend answers the stop with the run's own end, as the real one does.
      onStop: (world) => world.finish('interrupted'),
    });
    const running = chat.run();

    await vi.waitFor(() => expect(chat.source.listenerCount('SIGINT')).toBe(1));
    await vi.waitFor(() =>
      expect(chat.server.calls.map(({ name }) => name)).toContain('sendPrompt'),
    );
    chat.press();
    await expect(running).resolves.toBe(130);
    expect(chat.server.calls.map(({ name }) => name)).toContain('stopPrompt');
    expect(closeSession).toHaveBeenCalledOnce();
    expect(chat.exit).not.toHaveBeenCalled();
    expect(chat.source.listenerCount('SIGINT')).toBe(0);
  });

  it('ignores the same keypress seen twice, then force-quits after the window: cleanup, exit 130', async () => {
    // A prompt that never ends, even when stopped.
    const chat = await demo({ onPrompt: (world, text) => world.start(text) });

    void chat.run();
    await vi.waitFor(() =>
      expect(chat.server.calls.map(({ name }) => name)).toContain('sendPrompt'),
    );
    chat.press();
    chat.press();
    expect(chat.write.mock.calls.filter(([text]) => text.includes('Stopping…'))).toHaveLength(1);
    clock.advance(SAME_KEYPRESS_MS);
    chat.press();
    await vi.waitFor(() => expect(chat.exit).toHaveBeenCalledWith(130));
    expect(closeSession).toHaveBeenCalledOnce();
  });

  it('exits 130 when Ctrl+C arrives while the backend starts', async () => {
    const source = new EventEmitter();
    const exit = vi.fn<(code: number) => void>();

    vi.mocked(closeSession).mockClear();
    vi.mocked(openSession).mockImplementation(
      ({ signal }) =>
        new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('interrupted')), { once: true });
        }),
    );

    const running = runDemo({ env: {}, args: [], write: vi.fn(), source, exit });

    source.emit('SIGINT');
    await expect(running).resolves.toBe(130);
    expect(closeSession).not.toHaveBeenCalled();
  });

  it('says so when the tree it counts background work from is lost, and still ends the session', async () => {
    const chat = await demo({
      onPrompt: (world, text) => {
        world.start(text);
        world.tree.failed();
      },
    });

    await expect(chat.run()).resolves.toBe(1);
    expect(chat.printed()).toContain('✗ Lost the background status: ');
    // The channels were lost with the tree: the end of the run can no longer be told.
    expect(chat.printed()).toContain("✗ Lost the conversation's channels: ");
    expect(closeSession).toHaveBeenCalledOnce();
  });
});
