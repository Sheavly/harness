import { describe, expect, it } from 'vitest';
import { FAKE_CONVERSATION } from '../../testing/workbook-run.fake.js';
import { CHAT_HELP } from '../chat.constants.js';
import { leavingLive } from '../testing/live-session.fake.js';
import { messageIdOf } from '../testing/feed-items.fake.js';
import { hearAll, recordingChat, settle } from '../testing/chat-session.fake.js';

const FIRST = messageIdOf(1);

/** A chat with a run going and a line waiting behind it. */
function chatWithRun() {
  const chat = recordingChat();

  hearAll({
    session: chat.session,
    items: [
      chat.items.prompt({ messageId: FIRST, text: 'long job' }),
      chat.items.changed(['after']),
    ],
  });

  return chat;
}

describe('ChatSession: leaving', () => {
  it.each(['/exit', '/quit'])(
    '%s detaches: it tells the UI once, and the run, the queue and the conversation are left alone',
    async (command) => {
      const { session, fake, told } = chatWithRun();

      session.submit(command);
      session.submit('never sent');
      await settle();
      session.submit('also never sent');
      await settle();

      expect(told).toEqual(['send long job', 'busy', 'leave detach']);
      expect(fake.stops()).toBe(0);
      expect(fake.queuesSet).toEqual([]);
      expect(fake.submitted).toEqual([]);
      expect(session.queued).toEqual(['after']);
    },
  );

  it('knows the work a detach leaves going: the run and the lines waiting', () => {
    expect(recordingChat().session.pending).toEqual({ running: false, queued: 0 });
    expect(chatWithRun().session.pending).toEqual({ running: true, queued: 1 });
  });

  it('/exit mid-run, left through the real leave, says a run and a queued line go on', async () => {
    const { session } = chatWithRun();
    const live = await leavingLive({ attached: true, pending: () => session.pending });

    await live.leave('detach');

    expect(live.calls()).toEqual([]);
    expect(live.written).toEqual([
      `→ detached from conversation ${FAKE_CONVERSATION}; a run is still going and 1 line is queued. /stop stops it, /close ends the conversation, resume with --resume ${FAKE_CONVERSATION}\n`,
    ]);
  });

  it('says a typed line was handled without waiting for the run it left going', async () => {
    const { session, told } = chatWithRun();

    session.submit('/exit');
    await session.handled();

    expect(told).toContain('leave detach');
  });

  it('/close ends the conversation: it tells the UI once and drops the lines waiting, which a closing user does not want sent', async () => {
    const { session, fake, told } = chatWithRun();

    session.submit('/close');
    session.submit('never sent');
    await settle();

    expect(told.filter((line) => line.startsWith('leave'))).toEqual(['leave close']);
    expect(fake.queuesSet).toEqual([[]]);
    expect(fake.submitted).toEqual([]);
  });

  it('/stop stops the run going and keeps the conversation: no leave, the queue untouched', async () => {
    const { session, fake, told, output } = chatWithRun();

    session.submit('/stop');
    await settle();

    expect(fake.stops()).toBe(1);
    expect(output()).toContain('⏹ Stopping…');
    expect(told.filter((line) => line.startsWith('leave'))).toEqual([]);
    expect(fake.queuesSet).toEqual([]);
    expect(session.queued).toEqual(['after']);
  });

  it('/stop twice says it is already stopping, and asks the backend once', async () => {
    const { session, fake, output } = chatWithRun();

    session.submit('/stop');
    session.submit('/stop');
    await settle();

    expect(fake.stops()).toBe(1);
    expect(output()).toContain('Already stopping.');
  });

  it('/stop with nothing running says so and asks the backend nothing', async () => {
    const { session, fake, output } = recordingChat();

    session.submit('/stop');
    await session.idle();

    expect(fake.stops()).toBe(0);
    expect(output()).toContain('Nothing is running.');
  });

  it('refuses arguments to /stop and /close, and sends nothing to the model', async () => {
    const { session, fake, output, told } = recordingChat();

    session.submit('/stop now');
    session.submit('/close now');
    await session.idle();

    expect(output()).toContain('/stop takes no arguments.');
    expect(output()).toContain('/close takes no arguments.');
    expect(fake.submitted).toEqual([]);
    expect(told).toEqual([]);
  });

  it('lists /stop, /close, /exit and /quit in the help, and what each does', async () => {
    const { session, output } = recordingChat();

    session.submit('/help');
    await session.idle();

    for (const command of ['/stop', '/close', '/exit', '/quit']) {
      expect(output()).toContain(command);
    }

    expect(CHAT_HELP).toContain('/close ends the conversation');
    expect(CHAT_HELP).toContain('--resume');
  });
});
