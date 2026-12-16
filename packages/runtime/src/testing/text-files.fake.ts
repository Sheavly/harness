import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles } from '@sheavly/core/store/format.types';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';

/** The id of the conversation whose files `textFilesOf` serves. */
const textFilesId = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000e1');

/** The longest line the fake reads, as the port's default is long: a test may set a small one. */
const DEFAULT_MAX_LINE_BYTES = 32 * 1024 * 1024;

function notServed(name: string): never {
  throw new StoreError({
    reason: 'failed',
    message: `The text files of a test do not serve ${name}`,
  });
}

/**
 * The lines of `text` as the port's `readTextLines` yields them: one at a time, `terminated` false
 * only for a last line with no newline after it, and a line past `maxLineBytes` rejecting with a
 * `StoreError` that names the file and never the line.
 */
async function* linesOf(params: {
  name: string;
  text: string;
  maxLineBytes: number;
}): AsyncGenerator<{ text: string; terminated: boolean }> {
  const { name, maxLineBytes } = params;
  let rest = params.text;
  let number = 0;

  while (rest.length > 0) {
    const end = rest.indexOf('\n');
    const line = end === -1 ? rest : rest.slice(0, end);

    number += 1;

    if (Buffer.byteLength(line) > maxLineBytes) {
      throw new StoreError({
        reason: 'failed',
        message: `Could not use the stored conversations: Stored file ${name} could not be used: line ${String(number)} is longer than ${String(maxLineBytes)} bytes (it is not shown: a conversation is private)`,
        damaged: true,
      });
    }

    yield { text: line, terminated: end !== -1 };

    if (end === -1) return;

    rest = rest.slice(end + 1);
  }
}

/**
 * Test-only: the `ConversationFiles` of a conversation that holds `files` (a name to the text it
 * holds), serving what the readers of the old forms use of the port: `readTextLines`, `exists` and
 * `isLink` (a name in `links` is a link, which `exists` does not see). Any other method is not
 * served and throws a `StoreError`: a test of a reader that uses more has a mistake.
 */
export function textFilesOf(params: {
  files: Readonly<Record<string, string>>;
  links?: readonly string[];
  maxLineBytes?: number;
}): ConversationFiles {
  const { files, links = [], maxLineBytes = DEFAULT_MAX_LINE_BYTES } = params;

  return {
    id: textFilesId,
    exists: async (name) => name in files && !links.includes(name),
    isLink: async (name) => links.includes(name),
    readTextLines: (name) => linesOf({ name, text: files[name] ?? '', maxLineBytes }),
    readJsonLines: () => notServed('readJsonLines'),
    replaceJsonLines: () => notServed('replaceJsonLines'),
    listFiles: () => notServed('listFiles'),
    rewriteTextLines: () => notServed('rewriteTextLines'),
    readJsonDocument: () => notServed('readJsonDocument'),
    replaceJsonDocument: () => notServed('replaceJsonDocument'),
    channels: async () => [],
    readChannel: () => notServed('readChannel'),
    createChannels: () => notServed('createChannels'),
    addChannel: () => notServed('addChannel'),
    migrateChannels: () => notServed('migrateChannels'),
    conversation: async () => undefined,
  };
}
