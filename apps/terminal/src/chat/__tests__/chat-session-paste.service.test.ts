import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DateTime } from 'luxon';
import { describe, expect, it } from 'vitest';
import { AttachmentRefusedError } from '@sheavly/client/errors/attachment-refused.errors';
import { useTempFolders } from '@sheavly/testing/files/temp-folders.fake';
import { MAX_ATTACHMENT_FILE_BYTES } from '../../attachments/attachment-files.constants.js';
import { ClipboardReader } from '../../clipboard/clipboard-reader.service.js';
import { clipboardHolding } from '../../clipboard/testing/native-clipboard.fake.js';
import {
  FAST,
  DEEP,
  fakeChatConversation,
  recordingChat,
  settle,
} from '../testing/chat-session.fake.js';

const folders = useTempFolders({ prefix: 'chat-paste-', names: ['work'] });
const PNG_HEAD = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A PNG-looking image of `size` bytes: the signature, then filler. */
const imageOf = (size: number) => Uint8Array.from({ length: size }, (_, i) => PNG_HEAD[i] ?? 7);
/** The moment the chat's clock says it is, in the person's own time. */
const AT = DateTime.local(2026, 3, 12, 15, 30, 45, 123).toMillis();
const STAMPED = 'clipboard-20260312-153045-123.png';

/** A chat whose clipboard holds `held`, on a text-only model unless `vision`. */
function pasteChat(params: {
  held: Parameters<typeof clipboardHolding>[0];
  vision?: boolean;
  upload?: NonNullable<Parameters<typeof fakeChatConversation>[0]>['upload'];
  now?: () => number;
}) {
  const fake = fakeChatConversation({
    native: { [FAST]: [], [DEEP]: ['image/png'] },
    ...(params.upload && { upload: params.upload }),
  });
  const clipboard = new ClipboardReader({ clipboard: clipboardHolding(params.held) });
  const made = recordingChat({
    fake,
    cwd: folders.work,
    clipboard,
    now: params.now ?? (() => AT),
  });
  const typed = async (line: string) => {
    made.session.submit(line);
    await made.session.handled();
  };

  return { ...made, typed, ready: params.vision ? typed('/model Deep') : Promise.resolve() };
}

describe('/paste: an image on the clipboard', () => {
  it('uploads it under a name made from the time and stages it for the next message', async () => {
    const image = imageOf(120);
    const { typed, output, fake, ready } = pasteChat({ held: { image }, vision: true });

    await ready;
    await typed('/paste');

    expect(output()).toContain(
      `→ staged ${STAMPED} (image/png, 120 B); it is sent with your next message`,
    );
    expect(fake.uploaded).toEqual([{ bytes: image, mediaType: 'image/png', name: STAMPED }]);

    await typed('what is this?');

    expect(fake.files).toEqual([[{ attachment: expect.any(String) as string }]]);
  });

  it('takes an image far larger than a file may be inline: that is the point of uploading it', async () => {
    const size = 6 * 1024 * 1024;
    const { typed, output, fake, ready } = pasteChat({
      held: { image: imageOf(size) },
      vision: true,
    });

    await ready;
    await typed('/paste');

    expect(size).toBeGreaterThan(MAX_ATTACHMENT_FILE_BYTES);
    expect(output()).toContain(`→ staged ${STAMPED} (image/png, 6 MB)`);
    expect(output()).not.toContain('✗');
    expect(fake.uploaded[0]?.bytes.byteLength).toBe(size);
  });

  it('names two pastes by when each was made, so both are staged', async () => {
    let at = AT;
    const { typed, output, ready } = pasteChat({
      held: { image: imageOf(16) },
      vision: true,
      now: () => (at += 1),
    });

    await ready;
    await typed('/paste');
    await typed('/paste');

    expect(output().match(/→ staged clipboard-/g)).toHaveLength(2);
    expect(output()).not.toContain('already staged');
  });

  it('warns, as /attach does, when the model in use cannot see it, and still stages it', async () => {
    const { typed, output } = pasteChat({ held: { image: imageOf(16) } });

    await typed('/paste');

    expect(output()).toContain(`→ staged ${STAMPED}`);
    expect(output()).toContain(
      `⚠ Fast can't see images: ${STAMPED} will reach it as a placeholder.`,
    );
  });

  it('says why the backend refused it, against the name it was given, and stages nothing', async () => {
    const { typed, output } = pasteChat({
      held: { image: imageOf(16) },
      upload: () =>
        Promise.reject(
          new AttachmentRefusedError({
            status: 429,
            reason: 'quota_exceeded',
            message: 'The conversation holds as many attachments as it may',
          }),
        ),
    });

    await typed('/paste');
    await typed('/attachments');

    expect(output()).toContain(
      `✗ ${STAMPED}: The conversation holds as many attachments as it may`,
    );
    expect(output()).toContain('No files are staged.');
  });
});

describe('/paste: an upload that is stopped', () => {
  /** An upload that never answers until it is aborted, as a stalled backend never does. */
  const stalled = (_file: unknown, signal?: AbortSignal) =>
    new Promise<never>((_, reject) =>
      signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
    );

  it('is cancelled by stop (Ctrl+C, /stop), says so, stages nothing and lets the next line run', async () => {
    const { session, typed, output, fake } = pasteChat({
      held: { image: imageOf(16) },
      upload: stalled,
    });

    session.submit('/paste');
    await settle();

    expect(fake.uploaded).toHaveLength(1);
    expect(session.stop()).toBe('stopped');

    await session.handled();
    await typed('/attachments');

    expect(output()).toContain(`✗ ${STAMPED}: the upload was cancelled`);
    expect(output()).toContain('No files are staged.');
    expect(session.stop()).toBe('idle');
  });

  it('is told apart from a failure: a lost connection is the chat’s to show, not a cancel', async () => {
    const { typed, output } = pasteChat({
      held: { image: imageOf(16) },
      upload: () => Promise.reject(new TypeError('fetch failed')),
    });

    await typed('/paste');

    expect(output()).toContain('✗');
    expect(output()).toContain('fetch failed');
    expect(output()).not.toContain('cancelled');
  });
});

describe('/paste: files that were copied', () => {
  it('stages them as /attach does, in preference to a picture of them', async () => {
    const note = path.join(folders.work, 'note.txt');

    await writeFile(note, 'hello');

    const { typed, output, fake, ready } = pasteChat({
      held: { paths: [note], image: imageOf(16) },
      vision: true,
    });

    await ready;
    await typed('/paste');

    expect(output()).toContain('→ staged note.txt (text/plain, 5 B)');
    expect(fake.uploaded).toEqual([]);
  });

  it('refuses a path that is not absolute: another application named it, so it is not read from here', async () => {
    const note = path.join(folders.work, 'note.txt');

    await writeFile(note, 'hello');

    const { typed, output } = pasteChat({ held: { paths: ['note.txt', '~/secret.txt', note] } });

    await typed('/paste');

    expect(output()).toContain('✗ note.txt: the clipboard named a path that is not absolute');
    expect(output()).toContain('✗ ~/secret.txt: the clipboard named a path that is not absolute');
    expect(output()).toContain('→ staged note.txt (text/plain, 5 B)');
  });

  it('says what is wrong with a copied file, as /attach would', async () => {
    const { typed, output } = pasteChat({
      held: { paths: [path.join(folders.work, 'gone.png')] },
    });

    await typed('/paste');

    expect(output()).toContain('gone.png: no such file');
  });
});

describe('/paste: when there is nothing to stage, it says so', () => {
  it.each([
    ['holds nothing', { image: null }, 'Nothing to paste: the clipboard holds no image or files.'],
    [
      'cannot be read in this session',
      { image: undefined },
      '✗ Cannot paste: the clipboard cannot be read in this session.',
    ],
    [
      'holds an image in a format that is not sent',
      { image: Uint8Array.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]) },
      '✗ Cannot paste: the clipboard holds an image in a format this chat does not send',
    ],
    [
      'fails to be read',
      { fails: new Error('the owner went away') },
      '✗ Cannot paste: the clipboard could not be read (the owner went away).',
    ],
  ])('when the clipboard %s', async (_, held, said) => {
    const { typed, output, fake } = pasteChat({ held });

    await typed('/paste');

    expect(output()).toContain(said);
    expect(output()).toContain('/attach <path>');
    expect(fake.uploaded).toEqual([]);
  });

  it('says what a session with no way to read the clipboard needs, never nothing', async () => {
    const fake = fakeChatConversation();
    const made = recordingChat({
      fake,
      cwd: folders.work,
      clipboard: new ClipboardReader({ reason: 'this chat has no X11 display' }),
    });

    made.session.submit('/paste');
    await made.session.handled();

    expect(made.output()).toContain('✗ Cannot paste: this chat has no X11 display.');
  });
});
