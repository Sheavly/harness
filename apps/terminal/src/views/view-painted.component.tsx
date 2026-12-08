import { Text } from 'ink';
import type { SafeText } from '../render/terminal-text.types.js';

/**
 * A row the code highlighter made: escaped by it, its colour codes the only escapes in it, so it
 * is `SafeText` by `trustedSafeText` (in `codeRows`, its only producer) and is not escaped again,
 * which would show those codes as text.
 */
export function ViewPaintedRow(props: { row: SafeText; wrap: boolean }) {
  return <Text wrap={props.wrap ? 'wrap' : 'truncate-end'}>{props.row}</Text>;
}
