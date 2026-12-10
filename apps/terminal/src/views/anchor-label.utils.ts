import type { SafeText } from '../render/terminal-text.types.js';
import { ANCHOR_LABEL_MAX_CELLS, ANCHOR_MARK } from './anchor-label.constants.js';
import { cutLine, terminalLine } from './safe-lines.utils.js';

/**
 * The row above an anchored view, `↳ title`, for the card of its node: the title is the backend's
 * or the model's, so it is shown as one line with its odd characters as codes and cut to at most
 * `ANCHOR_LABEL_MAX_CELLS` cells and `columns`. None when the title says nothing (blank).
 */
export function anchorLabel(params: { title: string; columns: number }): SafeText | undefined {
  if (terminalLine(params.title) === '') return undefined;

  return cutLine({
    text: `${ANCHOR_MARK} ${params.title}`,
    columns: Math.min(params.columns, ANCHOR_LABEL_MAX_CELLS),
  });
}
