import { plainTerminalText } from '../render/terminal-text.utils.js';
import type { ClipboardRead, ClipboardSource } from './clipboard.types.js';
import { imageMediaTypeOf } from './image-type.utils.js';

/**
 * Reads what the clipboard holds that a chat can stage: files that were copied (a file manager),
 * else an image (a screenshot). It never throws for what is wrong with the clipboard: a session
 * with no way to read it, a read that failed, an image in a format the chat does not send are each
 * a `ClipboardRead` with a reason the user can read. The bytes an image has are what name its type.
 */
export class ClipboardReader {
  readonly #source: ClipboardSource;

  constructor(source: ClipboardSource) {
    this.#source = source;
  }

  async read(): Promise<ClipboardRead> {
    if ('reason' in this.#source) return { kind: 'unavailable', reason: this.#source.reason };

    const { clipboard } = this.#source;

    try {
      // Some platforms cannot say which files were copied: undefined is "not here", null "none".
      const paths = await clipboard.getFilePaths?.();

      if (paths && paths.length > 0) return { kind: 'files', paths };

      const bytes = await clipboard.getImage();

      if (bytes === undefined) {
        return { kind: 'unavailable', reason: 'the clipboard cannot be read in this session' };
      }

      if (bytes === null || bytes.byteLength === 0) return { kind: 'nothing' };

      const mediaType = imageMediaTypeOf(bytes);

      return mediaType
        ? { kind: 'image', bytes, mediaType }
        : {
            kind: 'unavailable',
            reason:
              'the clipboard holds an image in a format this chat does not send (it takes PNG, JPEG, GIF and WebP)',
          };
    } catch (caughtError) {
      // The helper rejects when a transfer fails (a clipboard owner that went away, a stalled
      // read): say so. Anything that is not an `Error` is a bug of the helper, so it is rethrown.
      if (!(caughtError instanceof Error)) throw caughtError;

      return {
        kind: 'unavailable',
        reason: `the clipboard could not be read (${plainTerminalText(caughtError.message)})`,
      };
    }
  }
}
