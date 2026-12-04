import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { ChatAttachments } from '../chat-attachments.service.js';
import { DEEP, FAST, fakeChatConversation, recordingChat } from '../testing/chat-session.fake.js';
import { messageIdOf } from '../testing/feed-items.fake.js';

const folders = useTempFolders({ prefix: 'chat-attachments-', names: ['work'] });
const PNG = Buffer.from([137, 80, 78, 71, 0, 1, 2, 3]);
const REF = attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac');

async function attachments() {
  await writeFile(path.join(folders.work, 'a.txt'), 'a');
  await writeFile(path.join(folders.work, 'b.txt'), 'b');

  return new ChatAttachments({
    conversation: fakeChatConversation().conversation,
    cwd: folders.work,
  });
}

describe('ChatAttachments, a send in flight', () => {
  it('clears only the files being sent: one staged while the send awaits stays', async () => {
    const staged = await attachments();

    await staged.attach(['a.txt']);

    const sent = staged.takeSent();

    // The backend has not answered yet: this is staged while the send is in flight.
    await staged.attach(['b.txt']);
    staged.clearSent({ sent, messageId: messageIdOf(1) });

    expect(staged.list()).toContain('b.txt');
    expect(staged.list()).not.toContain('a.txt');
    expect(staged.takeSent().inputs).toHaveLength(1);
  });

  it('keeps both when the send fails, as clearing only follows an accepted send', async () => {
    const fake = fakeChatConversation({ answer: () => Promise.reject(new Error('refused')) });
    const { session, output } = recordingChat({ fake, cwd: folders.work });

    await writeFile(path.join(folders.work, 'a.txt'), 'a');
    await writeFile(path.join(folders.work, 'b.txt'), 'b');
    session.submit('/attach a.txt');
    session.submit('look');
    session.submit('/attach b.txt');
    session.submit('/attachments');
    await session.handled();

    expect(output().endsWith('• a.txt (text/plain, 1 B)\n• b.txt (text/plain, 1 B)\n')).toBe(true);
  });
});

describe('the server notice for a message sent', () => {
  async function chat() {
    await writeFile(path.join(folders.work, 'shot.png'), PNG);
    await writeFile(path.join(folders.work, 'other.png'), PNG);

    const fake = fakeChatConversation({ native: { [FAST]: [], [DEEP]: ['image/png'] } });
    const made = recordingChat({ fake, cwd: folders.work });
    const typed = async (line: string) => {
      made.session.submit(line);
      await made.session.handled();
    };

    /** What the chat prints when the backend starts message `id` and says it did not see `names`. */
    const startedWith = (id: number, ...names: string[]) => {
      const before = made.output().length;

      made.session.hear(
        made.items.started({
          text: 'look',
          messageId: messageIdOf(id),
          attachmentNotices: names.map((name) => ({
            attachment: REF,
            name,
            reason: 'not_seen_by_model' as const,
          })),
        }),
      );

      return made.output().slice(before);
    };

    return { typed, startedWith };
  }

  const saying = (name: string) =>
    `⚠ The model can't see ${name}: it reached it as a placeholder. /model to switch.\n`;

  it('is not printed again for a file the user was warned about at /attach time', async () => {
    const { typed, startedWith } = await chat();

    await typed('/attach shot.png');
    await typed('look');

    expect(startedWith(1, 'shot.png')).toBe('');
  });

  it('names a file the user was not warned about, and only that one', async () => {
    const { typed, startedWith } = await chat();

    await typed('/attach shot.png');
    await typed('look');

    expect(startedWith(1, 'shot.png', 'else.png')).toBe(saying('else.png'));
  });

  it('is printed in full for a message of another client, and after a model switch', async () => {
    const { typed, startedWith } = await chat();

    await typed('/attach shot.png');
    await typed('look');
    await typed('/model Deep');
    await typed('/model Fast');

    expect(startedWith(1, 'shot.png')).toBe(saying('shot.png'));
    expect(startedWith(9, 'other.png')).toBe(saying('other.png'));
  });
});
