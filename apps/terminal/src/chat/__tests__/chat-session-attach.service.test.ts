import { mkdir, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { AttachmentRefusedError } from '@sheavly/client/errors/attachment-refused.errors';
import { MAX_ATTACHMENT_BYTES } from '@sheavly/protocol/attachment/attachment.constants';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { MAX_ATTACHMENT_FILE_BYTES } from '../../attachments/attachment-files.constants.js';
import {
  DEEP,
  FAST,
  fakeChatConversation,
  lineAnswer,
  recordingChat,
} from '../testing/chat-session.fake.js';
import { messageIdOf } from '../testing/feed-items.fake.js';

const folders = useTempFolders({ prefix: 'chat-attach-', names: ['work'] });
// FAST sees no file, DEEP takes images: the profile of a text-only model beside a vision one.
const NATIVE = { [FAST]: [], [DEEP]: ['image/png'] };
const PNG = Buffer.from([137, 80, 78, 71, 0, 1, 2, 3]);

/** A chat in a folder holding a PNG, a text file and a few files that cannot be attached. */
async function chat(
  params: {
    onVision?: boolean;
    queueing?: boolean;
    /** What the backend answers an upload with; it keeps the file unless a test says. */
    upload?: NonNullable<Parameters<typeof fakeChatConversation>[0]>['upload'];
  } = {},
) {
  const { work } = folders;

  await writeFile(path.join(work, 'shot.png'), PNG);
  await writeFile(path.join(work, 'note.txt'), 'hello');
  await writeFile(path.join(work, 'empty.txt'), '');
  await writeFile(path.join(work, 'tool.bin'), 'x');
  await writeFile(path.join(work, 'big.png'), Buffer.alloc(MAX_ATTACHMENT_FILE_BYTES + 1));
  await mkdir(path.join(work, 'folder.png'), { recursive: true });

  const fake = fakeChatConversation({
    native: NATIVE,
    ...(params.upload && { upload: params.upload }),
    ...(params.queueing && {
      answer: ({ text, messageId }) =>
        Promise.resolve(lineAnswer({ status: 'queued', messageId, queued: [text] })),
    }),
  });
  const made = recordingChat({ fake, cwd: work });
  const typed = async (line: string) => {
    made.session.submit(line);
    await made.session.handled();
  };

  if (params.onVision) await typed('/model Deep');

  const printed = (since: number) => made.output().slice(since);

  return { ...made, typed, printed, mark: () => made.output().length };
}

const WARNING = (names: string, model = 'Fast') =>
  `⚠ ${model} can't see images: ${names} will reach it as ${names.includes(',') ? 'placeholders' : 'a placeholder'}. /model to switch.`;

describe('/attach: the warning for a model that cannot see images', () => {
  it('stages an image for a vision model and says nothing about the model', async () => {
    const { typed, output } = await chat({ onVision: true });
    const before = output().length;

    await typed('/attach shot.png');

    expect(output().slice(before)).toBe(
      '→ staged shot.png (image/png, 8 B); it is sent with your next message\n',
    );
  });

  it('warns once, in one line, for an image staged for a text-only model, and still stages it', async () => {
    const { typed, output, session } = await chat();

    await typed('/attach shot.png');

    expect(output()).toContain(`${WARNING('shot.png')}\n`);
    expect(output().match(/can't see images/g)).toHaveLength(1);
    await typed('/attachments');
    expect(output()).toContain('• shot.png (image/png, 8 B)');
    expect(session.queued).toEqual([]);
  });

  it('does not warn for a file the model reads as text, even on a text-only model', async () => {
    const { typed, output } = await chat();

    await typed('/attach note.txt');

    expect(output()).toContain('→ staged note.txt (text/plain, 5 B)');
    expect(output()).not.toContain("can't see");
  });

  it('names every new image of one command in one warning', async () => {
    const { typed, output } = await chat();

    await typed('/attach shot.png note.txt');

    expect(output().match(/can't see images/g)).toHaveLength(1);
    expect(output()).toContain(WARNING('shot.png'));
  });

  it('treats a model the server does not describe as one that sees images', async () => {
    const fake = fakeChatConversation();
    const { session, output } = recordingChat({ fake, cwd: folders.work });

    await writeFile(path.join(folders.work, 'shot.png'), PNG);
    session.submit('/attach shot.png');
    await session.handled();

    expect(output()).toContain('→ staged shot.png');
    expect(output()).not.toContain("can't see");
  });

  it('warns again when the user switches to a text-only model while images are staged, once', async () => {
    const { typed, output, mark, printed } = await chat({ onVision: true });

    await typed('/attach shot.png');

    const before = mark();

    await typed('/model Fast');
    expect(printed(before)).toContain(WARNING('shot.png'));

    const again = mark();

    await typed('/model Fast');
    expect(printed(again)).not.toContain("can't see");
    await typed('/model Deep');
    await typed('/model Fast');
    expect(output().match(/can't see images/g)).toHaveLength(2);
  });

  it('says nothing on a switch when nothing is staged or when staged files can be read as text', async () => {
    const { typed, output } = await chat({ onVision: true });

    await typed('/model Fast');
    await typed('/model Deep');
    await typed('/attach note.txt');
    await typed('/model Fast');

    expect(output()).not.toContain("can't see");
  });
});

describe('/attach: what it refuses', () => {
  it('refuses a missing file, an unknown extension, a directory, an empty file and one larger than the server takes', async () => {
    const { typed, output } = await chat();

    await writeFile(path.join(folders.work, 'huge.png'), Buffer.alloc(MAX_ATTACHMENT_BYTES + 1));
    await typed('/attach nope.png tool.bin folder.png empty.txt huge.png');

    expect(output()).toContain('✗ nope.png: no such file');
    expect(output()).toContain('✗ tool.bin: no media type for ".bin" (can attach: .png');
    expect(output()).toContain('✗ folder.png: is not a regular file');
    expect(output()).toContain('✗ empty.txt: holds 0 bytes');
    expect(output()).toContain(
      `✗ huge.png: holds ${String(MAX_ATTACHMENT_BYTES + 1)} bytes; a file must hold 1 to ${String(MAX_ATTACHMENT_BYTES)}`,
    );
    await typed('/attachments');
    expect(output()).toContain('No files are staged.');
  });

  it('stages a file over what a prompt’s body takes by uploading it, and the next message names it', async () => {
    const { typed, output, fake } = await chat({ onVision: true });

    await typed('/attach big.png');

    expect(output()).toContain(
      '→ staged big.png (image/png, 2.0 MB); it is sent with your next message',
    );
    expect(fake.uploaded).toHaveLength(1);
    expect(fake.uploaded[0]).toMatchObject({ name: 'big.png', mediaType: 'image/png' });
    expect(fake.uploaded[0]?.bytes.byteLength).toBe(MAX_ATTACHMENT_FILE_BYTES + 1);

    await typed('look at this');

    expect(fake.files).toEqual([[{ attachment: expect.any(String) as string }]]);
  });

  it('says why the backend refused an upload, against the path typed, and stages nothing', async () => {
    const { typed, output } = await chat({
      upload: () =>
        Promise.reject(
          new AttachmentRefusedError({
            status: 422,
            reason: 'invalid_attachment',
            message: 'The bytes are not a PNG',
          }),
        ),
    });

    await typed('/attach big.png');
    await typed('/attachments');

    expect(output()).toContain('✗ big.png: The bytes are not a PNG');
    expect(output()).toContain('No files are staged.');
  });

  it('takes an absolute path, and a path with spaces in quotes, and refuses a second of one name', async () => {
    const { typed, output } = await chat({ onVision: true });

    await writeFile(path.join(folders.work, 'my note.txt'), 'hi');
    await typed(`/attach ${path.join(folders.work, 'note.txt')} "my note.txt"`);
    await typed('/attach note.txt');

    expect(output()).toContain('→ staged note.txt');
    expect(output()).toContain('→ staged my note.txt');
    expect(output()).toContain('✗ note.txt: a file with that name is already staged');
  });

  it('reads a leading ~/ from the home folder, not from the working folder', async () => {
    const { typed, output } = await chat();

    await typed('/attach ~/no-such-sheavly-file.png');

    expect(output()).toContain(
      `✗ ${path.join(homedir(), 'no-such-sheavly-file.png')}: no such file`,
    );
  });

  it('says how to use it when no path is given', async () => {
    const { typed, output } = await chat();

    await typed('/attach');

    expect(output()).toContain('/attach needs a file');
  });
});

describe('/attachments and /detach', () => {
  it('lists what is staged with name, type and size, and takes one off by name, or all', async () => {
    const { typed, output, mark, printed } = await chat({ onVision: true });

    await typed('/attach shot.png note.txt');

    const before = mark();

    await typed('/attachments');
    expect(printed(before)).toBe('• shot.png (image/png, 8 B)\n• note.txt (text/plain, 5 B)\n');
    await typed('/detach shot.png');
    expect(output()).toContain('→ detached shot.png');
    await typed('/detach nope.png');
    expect(output()).toContain('No staged file is called nope.png');
    await typed('/detach');
    expect(output()).toContain('→ detached note.txt');
    await typed('/attachments');
    expect(output()).toContain('No files are staged.');
  });
});

describe('sending staged files', () => {
  it('sends them with the next message and clears them once it is sent', async () => {
    const { typed, fake, output } = await chat({ onVision: true });

    await typed('/attach shot.png');
    await typed('look');
    await typed('again');

    expect(fake.submitted).toEqual(['look', 'again']);
    expect(fake.files[0]).toMatchObject([{ mediaType: 'image/png', name: 'shot.png' }]);
    expect(fake.files[1]).toEqual([]);
    await typed('/attachments');
    expect(output()).toContain('No files are staged.');
  });

  it('gives a line the backend queues behind a run the staged files too', async () => {
    const { typed, fake } = await chat({ onVision: true, queueing: true });

    await typed('/attach note.txt');
    await typed('later');

    expect(fake.files).toHaveLength(1);
    expect(fake.files[0]).toMatchObject([{ name: 'note.txt' }]);
  });

  it('keeps the staged files when the backend refuses the message', async () => {
    const fake = fakeChatConversation({
      native: NATIVE,
      answer: () => Promise.reject(new Error('refused')),
    });
    const { session, output } = recordingChat({ fake, cwd: folders.work });

    await writeFile(path.join(folders.work, 'note.txt'), 'hello');
    session.submit('/attach note.txt');
    session.submit('look');
    session.submit('/attachments');
    await session.handled();

    expect(output()).toContain('✗ refused');
    expect(output().endsWith('• note.txt (text/plain, 5 B)\n')).toBe(true);
  });

  it('shows what the backend says its model did not see, once, as a notice and not an error', () => {
    const { session, items, output } = recordingChat();
    const attachment = attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac');

    session.hear(
      items.started({
        text: 'look',
        messageId: messageIdOf(1),
        attachmentNotices: [{ attachment, name: 'shot.png', reason: 'not_seen_by_model' }],
      }),
    );

    expect(output()).toBe(
      "⚠ The model can't see shot.png: it reached it as a placeholder. /model to switch.\n",
    );
  });

  it('says nothing for a prompt_started with no notice', () => {
    const { session, items, output } = recordingChat();

    session.hear(items.started({ text: 'look', messageId: messageIdOf(1) }));

    expect(output()).toBe('');
  });
});
