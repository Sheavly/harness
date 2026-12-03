import { MAX_REPORTED_INVALID_LINES, RUN_LOG_FILE } from './replay.constants.js';
import type { ChannelDamage } from './replay.types.js';

/**
 * What is wrong with one channel's file, one line each, for a person; empty when nothing is. The
 * lines name the file (`channels/a1.jsonl`; a run's log, named `RUN_LOG_FILE`, is its own file),
 * never the text that was wrong.
 */
export function damageLines(params: { channel: string; damage: ChannelDamage }): string[] {
  const { channel, damage } = params;
  const file = channel === RUN_LOG_FILE ? RUN_LOG_FILE : `channels/${channel}.jsonl`;
  const lines: string[] = [];

  if (damage.truncatedLastLine) {
    lines.push(`${file}: the last line is cut off (a write a crash interrupted); it was not read`);
  }

  if (damage.invalidLineCount > 0) {
    const more = damage.invalidLineCount - damage.invalidLines.length;
    const numbers = `${damage.invalidLines.join(', ')}${more > 0 ? `, and ${String(more)} more (the first ${String(MAX_REPORTED_INVALID_LINES)} are named)` : ''}`;

    lines.push(
      `${file}: ${String(damage.invalidLineCount)} line(s) are not an entry of this channel and were skipped: line(s) ${numbers}`,
    );
  }

  if (damage.outOfOrder > 0) {
    lines.push(
      `${file}: ${String(damage.outOfOrder)} ${damage.outOfOrder === 1 ? 'entry' : 'entries'} out of order: the replay order may differ from the live one`,
    );
  }

  return lines;
}
