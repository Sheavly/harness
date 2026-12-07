/** @deprecated The old stream form exists only for conversations stored before channels; it is removed together with the old stream types. */

import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { migrationLineOf } from '@sheavly/storage/conversation-store/migration-stream.utils';
import type { RunStream } from './legacy-stream.types.js';
import { entryDataOfFrame, splitFrames } from './stream-text.utils.js';

/**
 * The entries of a run's `sessions.sse` the way the migration of a stored conversation reads its
 * stream (`migrationLineOf`): an entry in today's form, or an event of a type the schema no longer
 * knows, which is left out and counted by its label. Anything else a frame holds is `invalid`
 * and its text is never kept. A last frame with no terminator is a write cut off and is not read.
 */
export function readRunStream(text: string): RunStream {
  const entries: LegacyStreamEntry[] = [];
  const skipped: string[] = [];
  let invalid = 0;

  for (const frame of splitFrames(text).frames) {
    const data = entryDataOfFrame(frame);

    if (data === undefined) continue;

    const line = migrationLineOf(parseJson(data));

    if (line.read === 'entry') entries.push(line.entry);
    else if (line.read === 'skipped') skipped.push(line.label);
    else invalid += 1;
  }

  return { entries, skipped, invalid };
}

/** The JSON in `text`, or undefined (which no entry is) when it is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (caughtError) {
    // Bad JSON is counted as an invalid frame by the caller; its text is private and not kept.
    if (!(caughtError instanceof SyntaxError)) throw caughtError;

    return undefined;
  }
}
