import type { ViewsPanels } from './chat.types.js';

/** What `/views` prints: the panels, or the one `target` names. */
export function viewsSaid(params: { panels: ViewsPanels; target: string | undefined }): string {
  const { panels, target } = params;

  return target === undefined ? panels.list() : panels.show(target);
}
