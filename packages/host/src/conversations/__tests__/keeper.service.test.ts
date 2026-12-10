import { describe, expect, it, vi } from 'vitest';
import type { StoreError } from '@sheavly/core/errors/store.errors';
import { readHistoryEntries } from '@sheavly/core/store/history-log.helper';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { ConversationKeeper } from '../keeper.service.js';

const id = conversationIdSchema.parse('00000000-0000-4000-8000-000000000001');
const agent = sessionIdSchema.parse('7d9a2c41-5e0b-4f63-8a17-3c6e9b1d4f20');
const user = (content: string): HistoryMessage => ({ role: 'user', content, at: 1 });

/**
 * A keeper over a fresh in-memory store, and the store, to read back what it wrote. `onFailure`
 * is what the keeper tells its owner when writes start failing.
 */
function newKeeper(onFailure?: (failure: StoreError) => void) {
  const store = new MemoryConversationStore();

  return { store, keeper: new ConversationKeeper({ store, id, ...(onFailure && { onFailure }) }) };
}

describe('ConversationKeeper sub-agent history', () => {
  it('appends only what is new to the session’s own log, apart from the main one', async () => {
    const { store, keeper } = newKeeper();

    keeper.keepAgentHistory({ session: agent, messages: [user('task')] });
    keeper.keepAgentHistory({ session: agent, messages: [user('task'), user('more')] });
    keeper.keepHistory([user('main')]);
    await keeper.flush();

    expect(keeper.failure).toBeUndefined();
    expect(await readHistoryEntries(store.history({ id, session: agent }))).toEqual([
      user('task'),
      user('more'),
    ]);
    expect(await readHistoryEntries(store.history({ id }))).toEqual([user('main')]);
  });

  it('goes on after the entries a reopened sub-agent’s log holds, and appends what the repair added once', async () => {
    const { store, keeper } = newKeeper();
    const placeholder: HistoryMessage = {
      role: 'tool',
      toolCallId: 'call_1' as never,
      content: 'interrupted',
      isError: true,
      at: 2,
    };

    // The log holds two entries from the stopped process; the repair added a placeholder after them.
    await store.history({ id, session: agent }).append([
      { seq: 0, entry: user('task') },
      { seq: 1, entry: user('more') },
    ]);
    keeper.resumeAgentWith({
      session: agent,
      logged: 2,
      messages: [user('task'), user('more'), placeholder],
    });
    // The run that continues it hands over the whole history so far, and then what the run added.
    keeper.keepAgentHistory({
      session: agent,
      messages: [user('task'), user('more'), placeholder, user('next')],
    });
    keeper.keepAgentHistory({
      session: agent,
      messages: [user('task'), user('more'), placeholder, user('next')],
    });
    await keeper.flush();

    expect(keeper.failure).toBeUndefined();

    const seqs: number[] = [];

    for await (const record of store.history({ id, session: agent }).read()) seqs.push(record.seq);

    expect(seqs).toEqual([0, 1, 2, 3]);
    expect(await readHistoryEntries(store.history({ id, session: agent }))).toEqual([
      user('task'),
      user('more'),
      placeholder,
      user('next'),
    ]);
  });

  it('appends nothing for a reopened sub-agent whose history needed no repair', async () => {
    const { store, keeper } = newKeeper();

    await store.history({ id, session: agent }).append([{ seq: 0, entry: user('task') }]);
    keeper.resumeAgentWith({ session: agent, logged: 1, messages: [user('task')] });
    await keeper.flush();

    expect(await readHistoryEntries(store.history({ id, session: agent }))).toEqual([user('task')]);
  });

  it('writes a sub-agent history once when a turn added nothing', async () => {
    const { store, keeper } = newKeeper();

    keeper.keepAgentHistory({ session: agent, messages: [user('task')] });
    keeper.keepAgentHistory({ session: agent, messages: [user('task')] });
    await keeper.flush();

    expect(keeper.failure).toBeUndefined();
    expect(await readHistoryEntries(store.history({ id, session: agent }))).toEqual([user('task')]);
  });

  it('fails storage rather than write over a log when a history shrinks', async () => {
    const { store, keeper } = newKeeper();

    keeper.keepAgentHistory({ session: agent, messages: [user('a'), user('b')] });
    keeper.keepAgentHistory({ session: agent, messages: [user('a')] });
    await keeper.flush();

    expect(keeper.failure).toMatchObject({ name: 'StoreError' });
    expect(await readHistoryEntries(store.history({ id, session: agent }))).toHaveLength(2);
  });

  it('writes nothing when a turn added nothing, and does not fail', async () => {
    const { store, keeper } = newKeeper();

    keeper.keepHistory([user('a')]);
    keeper.keepHistory([user('a')]);
    keeper.keepHistory([user('a')]);
    await keeper.flush();

    expect(keeper.failure).toBeUndefined();
    expect(await readHistoryEntries(store.history({ id }))).toEqual([user('a')]);
  });

  it('stops writing at a failure, so nothing later is recorded out of order', async () => {
    const { store, keeper } = newKeeper();

    keeper.keepHistory([user('a'), user('b')]);
    keeper.keepHistory([user('a')]);
    keeper.keepHistory([user('a'), user('b'), user('c')]);
    await keeper.flush();

    expect(keeper.failure).toBeDefined();
    expect(await readHistoryEntries(store.history({ id }))).toHaveLength(2);
  });

  it('tells its owner once when writes start failing, not on each failed retry', async () => {
    const told: unknown[] = [];
    const { store, keeper } = newKeeper((failure) => told.push(failure));

    store.failWith(new Error('ENOSPC'));
    keeper.keepHistory([user('a')]);
    await keeper.flush();
    await keeper.recover();
    await keeper.recover();

    expect(told).toHaveLength(1);
  });

  it('is not poisoned by an owner callback that throws: recovery still writes what was lost', async () => {
    const rethrown: (() => void)[] = [];
    const spy = vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((run) => {
      rethrown.push(run);
    });
    const { store, keeper } = newKeeper(() => {
      throw new Error('owner bug');
    });

    try {
      store.failWith(new Error('ENOSPC'));
      keeper.keepHistory([user('a')]);
      await keeper.flush();
      store.failWith(undefined);
      await keeper.recover();
    } finally {
      spy.mockRestore();
    }

    expect(rethrown).toHaveLength(1);
    expect(keeper.failure).toBeUndefined();
    expect(await readHistoryEntries(store.history({ id }))).toEqual([user('a')]);
  });

  it('writes what a failed disk lost, in order, once it recovers, and clears the failure', async () => {
    const { store, keeper } = newKeeper();

    store.failWith(new Error('ENOSPC'));
    keeper.keepHistory([user('a')]);
    keeper.keepHistory([user('a'), user('b')]);
    await keeper.flush();
    expect(keeper.failure).toMatchObject({ name: 'StoreError' });

    await keeper.recover();
    expect(keeper.failure).toMatchObject({ name: 'StoreError' });

    store.failWith(undefined);
    await keeper.recover();

    expect(keeper.failure).toBeUndefined();
    expect(await readHistoryEntries(store.history({ id }))).toEqual([user('a'), user('b')]);
  });
});
