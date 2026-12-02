import { describe, expect, it } from 'vitest';
import { FAKE_CONVERSATION } from '../../testing/workbook-run.fake.js';
import { leavingLive as leaving } from '../testing/live-session.fake.js';

const DETACHED = `→ detached from conversation ${FAKE_CONVERSATION} (resume with --resume ${FAKE_CONVERSATION}, end it with /close)\n`;

/** An error as Node reports a write to a terminal that is gone. */
function goneTerminal(code: string): Error {
  return Object.assign(new Error(`write ${code}`), { code });
}

describe('createLeave', () => {
  it('detaches from a backend it only connected to: no close, no queue edit, no stop, one line', async () => {
    const chat = await leaving({ attached: true });

    await chat.leave('detach');

    expect(chat.calls()).toEqual([]);
    expect(chat.stops()).toBe(0);
    expect(chat.subscriptions.signal.aborted).toBe(true);
    expect(chat.written).toEqual([DETACHED]);
  });

  it('says it once however many routes leave, and the first route decides', async () => {
    const chat = await leaving({ attached: true });

    await Promise.all([chat.leave('detach'), chat.leave('close'), chat.leave('detach')]);

    expect(chat.calls()).toEqual([]);
    expect(chat.written).toEqual([DETACHED]);
  });

  it('closes the conversation and says it ended, on `close`', async () => {
    const chat = await leaving({ attached: true });

    await chat.leave('close');

    expect(chat.calls()).toEqual(['closeConversation']);
    expect(chat.subscriptions.signal.aborted).toBe(true);
    expect(chat.written).toEqual(['→ conversation ended\n']);
  });

  it('never stops a backend it only connected to, even on `close`', async () => {
    const chat = await leaving({ attached: true });

    await chat.leave('close');

    expect(chat.stops()).toBe(0);
  });

  it('closes the conversation and stops the backend it started when it detaches: it cannot outlive it', async () => {
    const chat = await leaving({ attached: false });

    await chat.leave('detach');

    expect(chat.calls()).toEqual(['closeConversation']);
    expect(chat.stops()).toBe(1);
    expect(chat.subscriptions.signal.aborted).toBe(true);
    expect(chat.written).toEqual(['→ conversation ended\n']);
  });

  it('stops the backend it started on `close`, once', async () => {
    const chat = await leaving({ attached: false });

    await chat.leave('close');

    expect(chat.calls()).toEqual(['closeConversation']);
    expect(chat.stops()).toBe(1);
  });

  it('says a run goes on and lines wait when it detaches with them, still in one line', async () => {
    const chat = await leaving({
      attached: true,
      pending: () => ({ running: true, queued: 2 }),
    });

    await chat.leave('detach');

    expect(chat.calls()).toEqual([]);
    expect(chat.written).toEqual([
      `→ detached from conversation ${FAKE_CONVERSATION}; a run is still going and 2 lines are queued. /stop stops it, /close ends the conversation, resume with --resume ${FAKE_CONVERSATION}\n`,
    ]);
  });

  it('says nothing of a run on `close`: the conversation ended', async () => {
    const chat = await leaving({
      attached: true,
      pending: () => ({ running: true, queued: 2 }),
    });

    await chat.leave('close');

    expect(chat.written).toEqual(['→ conversation ended\n']);
  });

  it.each(['EPIPE', 'EIO', 'ERR_STREAM_DESTROYED'])(
    'finishes leaving when the write fails with %s: the conversation is still closed and the backend stopped',
    async (code) => {
      const chat = await leaving({
        attached: false,
        write: () => {
          throw goneTerminal(code);
        },
      });

      await expect(chat.leave('detach')).resolves.toBeUndefined();

      expect(chat.calls()).toEqual(['closeConversation']);
      expect(chat.stops()).toBe(1);
    },
  );

  it('does not hide a write that fails for another reason', async () => {
    const chat = await leaving({
      attached: true,
      write: () => {
        throw new Error('a bug');
      },
    });

    await expect(chat.leave('detach')).rejects.toThrow('a bug');
  });

  it('keeps an error the output reports later from crashing the process', async () => {
    const chat = await leaving({ attached: true });

    await chat.leave('detach');

    // An EventEmitter throws an 'error' nobody listens for.
    expect(() => chat.output.emit('error', goneTerminal('EPIPE'))).not.toThrow();
  });
});
