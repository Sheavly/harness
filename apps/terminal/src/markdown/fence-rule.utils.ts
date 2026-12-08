import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import {
  FENCE_LABEL_OVERHEAD,
  FENCE_RULE_CHAR,
  FENCE_RULE_LEAD,
  FENCE_RULE_WIDTH,
  FENCE_TAG_MAX,
} from './markdown.constants.js';

/**
 * The rule that opens a fenced code block, with its language: `── ts ─────────`. It stands where
 * the raw ```` ```ts ```` line was, so a block is delimited by a rule and an indent, with colour
 * or without. Never wider than `width`: the tag is cut with an ellipsis if it is long or the
 * width is short, and left out when no column is left for it. The tag is the model's text, so it
 * is escaped here (a control character is shown as its code, a lone surrogate replaced) whatever
 * the caller did.
 */
export function fenceRule(params: { tag: string; width: number }): string {
  const { tag, width } = params;
  const total = Math.min(Math.max(width, 1), FENCE_RULE_WIDTH);
  const room = Math.min(FENCE_TAG_MAX, total - FENCE_LABEL_OVERHEAD);
  const label = tag === '' || room < 1 ? '' : ` ${cutTag({ tag, room })} `;
  const lead = Math.min(FENCE_RULE_LEAD, total);
  const fill = Math.max(total - lead - visibleWidth(label), 0);

  return `${FENCE_RULE_CHAR.repeat(lead)}${label}${FENCE_RULE_CHAR.repeat(fill)}`;
}

/** The escaped tag in `room` columns; the cut leaves a style reset behind, which the tag has no use for. */
function cutTag(params: { tag: string; room: number }): string {
  const escaped = plainTerminalText(params.tag.toWellFormed());

  return stripVTControlCharacters(truncateToWidth(escaped, params.room, '…'));
}
