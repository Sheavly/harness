import { NO_VIEWS_SAID } from './chat.constants.js';
import type { ViewsPanels } from './chat.types.js';

/** What `/views` prints: the panels, or the one `target` names; the plain answer where no screen draws views. */
export function viewsSaid(params: {
  panels: ViewsPanels | undefined;
  target: string | undefined;
}): string {
  const { panels, target } = params;

  if (!panels) return NO_VIEWS_SAID;

  return target === undefined ? panels.list() : panels.show(target);
}
