import { StoreError } from '@sheavly/core/errors/store.errors';
import type { ConversationFiles } from '@sheavly/core/store/format.types';

/** A refusal that names the file and the reason and never what the file holds. */
export function fileRefusal(params: {
  file: string;
  reason: string;
  damaged: boolean;
}): StoreError {
  return new StoreError({
    reason: 'failed',
    message: `Could not use the stored conversations: Stored file ${params.file} could not be used: ${params.reason}`,
    damaged: params.damaged,
  });
}

function parseLine(params: { file: string; text: string; line: number }): unknown {
  try {
    return JSON.parse(params.text);
  } catch (caughtError) {
    // A SyntaxError's message quotes the text around the fault, and a conversation is private.
    if (!(caughtError instanceof SyntaxError)) throw caughtError;

    throw fileRefusal({
      file: params.file,
      reason: `line ${String(params.line)} is not valid JSON (it is not shown: a conversation is private)`,
      damaged: true,
    });
  }
}

/**
 * The parsed JSON of each line of the file `file`, in order, with its number from 1: read through
 * the port's line reader, one line held at a time, so a long file is never held whole and every
 * call is a new pass. A file that is not there has no line; a last line with no newline is a write
 * that was cut off and is not read; a line past the port's line limit rejects there. A line that is
 * not JSON is a damaged file.
 */
export async function* jsonLinesOf(params: {
  files: ConversationFiles;
  file: string;
}): AsyncGenerator<{ json: unknown; line: number }> {
  const { files, file } = params;
  let line = 0;

  for await (const { text, terminated } of files.readTextLines(file)) {
    if (!terminated) return;

    line += 1;

    yield { json: parseLine({ file, text, line }), line };
  }
}
