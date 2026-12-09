import { Box } from 'ink';
import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';
import { viewId } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';

/**
 * The views the chat shows live, one under the other, each through the catalogue in its
 * attribution frame (`ViewFrame`); nothing a view holds is drawn any other way. Draw it inside
 * `terminalViews`, whose runtime is the one the views came from.
 */
export function LiveViews(props: { views: readonly ResolvedView[] }) {
  return (
    <Box flexDirection="column">
      {props.views.map((view) => (
        <ViewFrame key={`${viewId(view)}#${String(view.placedAt)}`} view={view} />
      ))}
    </Box>
  );
}
