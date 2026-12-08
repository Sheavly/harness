import { Text } from 'ink';
import { bodyColumns } from './view-bounds.utils.js';
import { useViewEnvironment } from './view-environment.component.js';
import { DIVIDER_MARK } from './views.constants.js';

/** The `divider` component: a rule as wide as the body, secondary. It holds no author text. */
export function DividerView() {
  const { columns, palette, noColor } = useViewEnvironment();

  return (
    <Text {...(!noColor && { color: palette.colors.text.secondary })} wrap="truncate-end">
      {DIVIDER_MARK.repeat(bodyColumns(columns))}
    </Text>
  );
}
