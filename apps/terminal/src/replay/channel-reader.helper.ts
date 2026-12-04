import { compareEntryOrder } from '@sheavly/protocol/channel/channel.utils';
import { ReplayReadError } from '../errors/replay.errors.js';
import { readFileLines } from './channel-lines.helper.js';
import { parseChannelLine } from './channel-line.utils.js';
import type { FilePool } from './file-pool.service.js';
import { MAX_REPORTED_INVALID_LINES } from './replay.constants.js';
import type {
  ChannelDamage,
  ChannelFile,
  FileLine,
  OpenChannel,
  ReplayEntry,
} from './replay.types.js';

/** Files `line` as not an entry in `damage`, keeping its number while there is room. */
function keepInvalidLine(params: { damage: ChannelDamage; line: number }): void {
  const { damage, line } = params;

  damage.invalidLineCount += 1;
  if (damage.invalidLines.length < MAX_REPORTED_INVALID_LINES) damage.invalidLines.push(line);
}

/** A file's damage before any line was read. */
export function emptyDamage(): ChannelDamage {
  return { truncatedLastLine: false, invalidLines: [], invalidLineCount: 0, outOfOrder: 0 };
}

/**
 * The entry `line` is, as `parse` reads its text, or none when it is blank or damaged, which
 * `damage` then records.
 */
export function entryOfLine(params: {
  line: FileLine;
  parse: (text: string) => ReplayEntry | undefined;
  damage: ChannelDamage;
}): ReplayEntry | undefined {
  const { line, parse, damage } = params;

  if (!line.terminated) {
    // A cut-off last line is a crash's, whatever it holds; only a blank one is not worth saying.
    if (line.tooLong || line.text.trim() !== '') damage.truncatedLastLine = true;

    return undefined;
  }

  if (line.tooLong) {
    keepInvalidLine({ damage, line: line.number });

    return undefined;
  }

  if (line.text.trim() === '') return undefined;

  const entry = parse(line.text);

  if (entry === undefined) keepInvalidLine({ damage, line: line.number });

  return entry;
}

/**
 * Opens the log of `channel` for reading, one entry at a time: nothing is read until the first
 * entry is asked for, and the file is read in chunks through `pool`, which holds it open for one
 * chunk only, so neither memory nor open files grow with the log. A blank line is skipped; a line
 * that is not an entry, or is longer than `MAX_CHANNEL_LINE_CHARS`, is skipped and counted in
 * `damage` (never quoted); a last line with no terminator is a write cut off, as the store itself
 * reads it: it is not read and `damage.truncatedLastLine` says so. An entry that compares before
 * the one the channel gave just before it is still given, in its place, and counted in
 * `damage.outOfOrder`: replay never sorts, so it says when its order may not be the live one.
 * `damage` is whole once `entries` has finished. A file that cannot be read throws
 * `ReplayReadError` naming the channel, from the `next` that needed it.
 */
export function openChannel(params: { channel: ChannelFile; pool: FilePool }): OpenChannel {
  const { channel, pool } = params;
  const damage = emptyDamage();
  const parse = (text: string) => parseChannelLine({ text, channel: channel.channel });

  async function* entries() {
    let previous: ReplayEntry | undefined;

    try {
      for await (const line of readFileLines({ file: channel.file, pool })) {
        const entry = entryOfLine({ line, parse, damage });

        if (entry === undefined) continue;

        if (previous !== undefined && compareEntryOrder({ a: previous, b: entry }) > 0) {
          damage.outOfOrder += 1;
        }

        previous = entry;
        yield entry;
      }
    } catch (caughtError) {
      throw new ReplayReadError({ channel: channel.channel, cause: caughtError });
    }
  }

  return { ...channel, entries: entries(), damage };
}
