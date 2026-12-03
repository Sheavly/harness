import { StringDecoder } from 'node:string_decoder';
import type { FilePool } from './file-pool.service.js';
import { LineSplitter } from './line-splitter.service.js';
import { CHUNK_BYTES } from './replay.constants.js';
import type { FileLine } from './replay.types.js';

/**
 * The lines of `file`, one at a time, read in chunks through `pool`, so a channel of hundreds of
 * megabytes is never in memory whole and no file stays open between two lines. Blank lines are
 * yielded too (they have a number); only the last line can be unterminated, and it is yielded with
 * `terminated: false`: a write a crash cut off. A line over `MAX_CHANNEL_LINE_CHARS` is yielded
 * with `tooLong` and no text. The decoder keeps a character that a chunk splits. Throws what the
 * pool throws, from the `next` that needed the file.
 */
export async function* readFileLines(params: {
  file: string;
  pool: FilePool;
}): AsyncGenerator<FileLine> {
  const { file, pool } = params;
  const decoder = new StringDecoder('utf8');
  const splitter = new LineSplitter();
  let position = 0;

  for (;;) {
    const bytes = await pool.read({ file, position, length: CHUNK_BYTES });

    if (bytes.length === 0) break;

    position += bytes.length;
    yield* splitter.push(decoder.write(bytes));
  }

  yield* splitter.push(decoder.end());

  const last = splitter.finish();

  if (last !== undefined) yield last;
}
