import { EventEmitter } from 'node:events';
import { vi } from 'vitest';
import type { PendingWork } from '../chat.types.js';
import { createLeave } from '../leave.helper.js';
import { fakeServer } from '@sheavly/client/testing/fake-server.fake';
import type { Backend } from '../../client/client.types.js';
import { RemoteConversation } from '../../client/conversation.service.js';
import { backendOver } from '../../testing/remote-conversation.fake.js';
import { FAKE_CONVERSATION, fakeConversationDetails } from '../../testing/workbook-run.fake.js';

/**
 * Test-only: a leave (`createLeave`) over a live conversation, with what it wrote, the
 * subscriptions it should abort and the terminal's output it listens to. `pending` is the work
 * going on when it leaves (none by default); `write` replaces what writes the lines.
 */
export async function leavingLive(params: {
  attached: boolean;
  pending?: () => PendingWork;
  write?: (text: string) => void;
}) {
  const live = await liveSession(params);
  const written: string[] = [];
  const subscriptions = new AbortController();
  const output = new EventEmitter();
  const leave = createLeave({
    backend: live.backend,
    conversation: live.conversation,
    write: params.write ?? ((text) => written.push(text)),
    output,
    subscriptions,
    pending: params.pending ?? (() => ({ running: false, queued: 0 })),
  });

  return { ...live, leave, written, subscriptions, output };
}

/**
 * Test-only: a conversation that is live on a fake server, joined as `--resume` joins it, and the
 * backend it is on: one the terminal only connected to (`attached`) or one it started itself.
 * `calls` are the requests made after the join, by route name, so a test sees what leaving did to
 * the conversation (a close, a queue edit, a stop); `stops` is how often the backend was stopped.
 */
export async function liveSession(params: { attached: boolean }) {
  const server = fakeServer({
    getConversation: () => fakeConversationDetails('/work'),
    closeConversation: () => undefined,
    setQueue: () => undefined,
    stopPrompt: () => undefined,
  });
  const stop = vi.fn(async () => undefined);
  // As `connectBackend` makes them: stopping a backend that was only connected to does nothing, so
  // `stops` counts a backend that was really stopped.
  const backend: Backend = params.attached
    ? { ...backendOver(server), attached: true, stop: async () => undefined }
    : { ...backendOver(server), stop };
  const conversation = await RemoteConversation.join({ backend, id: FAKE_CONVERSATION });

  if (!conversation) throw new Error('the fake conversation is not live');

  const joined = server.calls.length;

  return {
    backend,
    conversation,
    calls: () => server.calls.slice(joined).map(({ name }) => name),
    stops: () => stop.mock.calls.length,
  };
}
