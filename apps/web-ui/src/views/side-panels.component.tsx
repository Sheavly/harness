import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';
import { useWidthClass } from '@sheavly/ui-react/views/views.helper';
import { LAYOUT_TEXT } from './views.constants.js';
import type { ViewListProps } from './views.types.js';

/**
 * The panels (the task tree, an extension's board): beside the transcript on a wide page, and
 * folded below it on a narrower one, where they would crowd the chat. They open on a wide page and
 * stay closed otherwise until the reader opens them; the count says what is in them.
 */
export function SidePanels(props: ViewListProps) {
  const { views } = props;
  const wide = useWidthClass() === 'wide';

  return (
    <aside className="sw-panels" aria-label={LAYOUT_TEXT.panels}>
      <details open={wide}>
        <summary>
          {LAYOUT_TEXT.panels} ({views.length})
        </summary>
        <div className="sw-panels-list">
          {views.map((view) => (
            <ViewFrame key={view.key} view={view} />
          ))}
        </div>
      </details>
    </aside>
  );
}
