import { describe, expect, it } from 'vitest';
import type { NativeClipboard } from '@earendil-works/pi-tui';
import { ClipboardReader } from '../clipboard-reader.service.js';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const TIFF = Uint8Array.from([0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0]);

/** A helper holding `image` and, when the platform can say, the copied `paths`. */
function clipboardHolding(params: {
  image?: Uint8Array | null | undefined;
  paths?: string[] | null | undefined;
  fails?: unknown;
  canSayPaths?: boolean;
}): NativeClipboard {
  const { paths = null, fails, canSayPaths = true } = params;
  // `undefined` is an answer of the helper ("cannot be read here"), so only an absent key is `null`.
  const image = 'image' in params ? params.image : null;
  // A helper may reject with anything; the cast says so to the rule that wants errors.
  const rejection = fails as Error;
  const read = <T>(value: T) =>
    fails === undefined ? Promise.resolve(value) : Promise.reject(rejection);

  return {
    getText: () => Promise.resolve(null),
    getImage: () => read(image),
    ...(canSayPaths && { getFilePaths: () => read(paths) }),
  };
}

const readOf = (clipboard: NativeClipboard) => new ClipboardReader({ clipboard }).read();

describe('ClipboardReader', () => {
  it('reads an image, naming its type by its bytes', async () => {
    expect(await readOf(clipboardHolding({ image: PNG }))).toEqual({
      kind: 'image',
      bytes: PNG,
      mediaType: 'image/png',
    });
  });

  it('prefers copied files to the picture a file manager may put beside them', async () => {
    expect(
      await readOf(
        clipboardHolding({ image: PNG, paths: ['/home/me/shot.png', '/home/me/b.png'] }),
      ),
    ).toEqual({ kind: 'files', paths: ['/home/me/shot.png', '/home/me/b.png'] });
  });

  it('reads an image on a platform that cannot say which files were copied', async () => {
    expect(await readOf(clipboardHolding({ image: PNG, canSayPaths: false }))).toMatchObject({
      kind: 'image',
    });
  });

  it.each([
    ['holds no image', clipboardHolding({ image: null })],
    ['holds an empty image', clipboardHolding({ image: new Uint8Array() })],
    ['holds no files', clipboardHolding({ image: null, paths: [] })],
  ])('says there is nothing when the clipboard %s', async (_, clipboard) => {
    expect(await readOf(clipboard)).toEqual({ kind: 'nothing' });
  });

  it('says so when the helper cannot read the clipboard in this session', async () => {
    expect(await readOf(clipboardHolding({ image: undefined }))).toEqual({
      kind: 'unavailable',
      reason: 'the clipboard cannot be read in this session',
    });
  });

  it('says what it cannot send, naming the formats it can, for an image in another format', async () => {
    expect(await readOf(clipboardHolding({ image: TIFF }))).toEqual({
      kind: 'unavailable',
      reason: expect.stringContaining('PNG, JPEG, GIF and WebP') as string,
    });
  });

  it('turns a failed read into a reason, printed without the control characters a message may hold', async () => {
    const failed = new Error('transfer failed \u001b[31mred\u001b[0m');
    const read = await readOf(clipboardHolding({ fails: failed }));

    expect(read.kind).toBe('unavailable');
    expect(read.kind === 'unavailable' && read.reason).toContain('could not be read');
    expect(read.kind === 'unavailable' && read.reason).not.toContain('\u001b');
  });

  it('rethrows what is not an error: that is a bug of the helper, not a clipboard to describe', async () => {
    await expect(readOf(clipboardHolding({ fails: 'boom' }))).rejects.toBe('boom');
  });

  it('answers a session with no way to read the clipboard with the reason it has none', async () => {
    const reader = new ClipboardReader({ reason: 'this chat has no X11 display' });

    expect(await reader.read()).toEqual({
      kind: 'unavailable',
      reason: 'this chat has no X11 display',
    });
  });
});
